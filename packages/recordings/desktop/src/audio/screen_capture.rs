//! This Mac's own sound on macOS 13.0 to 14.1, which has no process tap, and on
//! later Macs whose tap delivers only silence.
//!
//! macOS files ScreenCaptureKit under Screen Recording. No picture is asked for
//! beyond the two-pixel one the stream insists on, and it is thrown away by
//! never being listened for. Later Macs come here only when Screen Recording is already allowed (`allowed`).

use std::ffi::c_void;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass};
use objc2_core_media::{CMSampleBuffer, CMTime, CMTimeFlags};
use objc2_foundation::{NSArray, NSError};
use objc2_screen_capture_kit::{
    SCContentFilter, SCShareableContent, SCStream, SCStreamConfiguration, SCStreamDelegate,
    SCStreamOutput, SCStreamOutputType,
};
use rtrb::{Producer, RingBuffer};

use super::{Health, InputDevice, OpenInput};

const RATE: u32 = 48_000;
/// Long enough for a person to answer the system's question.
const PATIENCE: Duration = Duration::from_secs(60);
/// For a switch in the middle of a meeting. The microphone's samples wait in a
/// ring of four seconds meanwhile, and up to three of these waits follow each
/// other.
const QUICKLY: Duration = Duration::from_secs(1);

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
}

/// Is Screen Recording already allowed? Looks without asking the person.
pub fn allowed() -> bool {
    // SAFETY: takes nothing, and every macOS this app runs on has it.
    available() && unsafe { CGPreflightScreenCaptureAccess() }
}

struct Listener {
    samples: Mutex<Producer<f32>>,
    stopped: AtomicBool,
}

define_class!(
    // SAFETY: a plain NSObject with no subclassing rules and no `Drop`.
    #[unsafe(super(NSObject))]
    #[name = "LcContextMeetingAudioListener"]
    #[ivars = Listener]
    struct AudioListener;

    unsafe impl NSObjectProtocol for AudioListener {}

    unsafe impl SCStreamOutput for AudioListener {
        #[unsafe(method(stream:didOutputSampleBuffer:ofType:))]
        fn heard(&self, _stream: &SCStream, buffer: &CMSampleBuffer, kind: SCStreamOutputType) {
            if kind == SCStreamOutputType::Audio {
                self.keep(buffer);
            }
        }
    }

    unsafe impl SCStreamDelegate for AudioListener {
        #[unsafe(method(stream:didStopWithError:))]
        fn stopped(&self, _stream: &SCStream, error: &NSError) {
            log::warn!(
                "[capture] the screen capture stream stopped ({})",
                error.code()
            );
            self.ivars().stopped.store(true, Ordering::SeqCst);
        }
    }
);

impl AudioListener {
    fn new(samples: Producer<f32>) -> Retained<Self> {
        let this = Self::alloc().set_ivars(Listener {
            samples: Mutex::new(samples),
            stopped: AtomicBool::new(false),
        });
        // SAFETY: `NSObject`'s own `init`.
        unsafe { msg_send![super(this), init] }
    }

    fn keep(&self, buffer: &CMSampleBuffer) {
        // SAFETY: the buffer is alive for this call, and `floats` is as long as
        // the bytes copied. One channel was asked for, so they are the samples.
        let floats = unsafe {
            let Some(data) = buffer.data_buffer() else {
                return;
            };
            let mut floats = vec![0f32; data.data_length() / size_of::<f32>()];
            let bytes = floats.len() * size_of::<f32>();
            let Some(first) =
                NonNull::new(floats.as_mut_ptr().cast::<c_void>()).filter(|_| bytes > 0)
            else {
                return;
            };
            if data.copy_data_bytes(0, bytes, first) != 0 {
                return;
            }
            floats
        };
        let mut samples = self.ivars().samples.lock().unwrap();
        for sample in floats {
            let _ = samples.push(sample);
        }
    }
}

struct Stream {
    stream: Retained<SCStream>,
    /// The stream does not keep its listener alive.
    listener: Retained<AudioListener>,
    patience: Duration,
}

impl InputDevice for Stream {
    fn health(&mut self) -> Health {
        if self.listener.ivars().stopped.load(Ordering::SeqCst) {
            return Health::Reopen;
        }
        Health::Good
    }

    fn others_playing(&mut self) -> bool {
        // With no tap this is the only way, and opening it again can take a
        // minute, so a quiet call is left alone.
        super::macos::has_tap() && super::macos::another_process_plays()
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        // Waited for, so nothing is delivered to a listener that is gone.
        let _ = finish(
            |done| unsafe { self.stream.stopCaptureWithCompletionHandler(Some(done)) },
            self.patience.min(Duration::from_secs(2)),
        );
    }
}

pub fn available() -> bool {
    AnyClass::get(c"SCStreamConfiguration")
        .is_some_and(|class| class.instance_method(sel!(setCapturesAudio:)).is_some())
}

/// Call something that answers with an error or nothing, and wait for it.
fn finish(
    call: impl FnOnce(&block2::DynBlock<dyn Fn(*mut NSError)>),
    limit: Duration,
) -> Result<(), String> {
    let (done, answer) = mpsc::channel();
    let handler = RcBlock::new(move |error: *mut NSError| {
        // SAFETY: null, or an error alive for this call.
        let _ = done.send(unsafe { error.as_ref() }.map(NSError::code));
    });
    call(&handler);
    match answer.recv_timeout(limit) {
        Ok(None) => Ok(()),
        Ok(Some(code)) => Err(format!("screen capture answered {code}")),
        Err(_) => Err("screen capture did not answer".into()),
    }
}

/// A filter for sound alone: any display will do, since no picture is kept.
fn any_display(patience: Duration) -> Result<Retained<SCContentFilter>, String> {
    struct Filter(Retained<SCContentFilter>);
    // SAFETY: made on the callback's thread, handed over once, used by one.
    unsafe impl Send for Filter {}

    let (done, answer) = mpsc::channel();
    let handler = RcBlock::new(
        move |content: *mut SCShareableContent, error: *mut NSError| {
            // SAFETY: each is null or alive for this call.
            let made = unsafe {
                match (content.as_ref(), error.as_ref()) {
                    (_, Some(error)) => {
                        Err(format!("screen capture is not allowed ({})", error.code()))
                    }
                    (Some(content), None) => content
                        .displays()
                        .firstObject()
                        .ok_or("there is no display".to_owned())
                        .map(|display| {
                            let nothing = NSArray::new();
                            Filter(SCContentFilter::initWithDisplay_excludingWindows(
                                SCContentFilter::alloc(),
                                &display,
                                &nothing,
                            ))
                        }),
                    (None, None) => Err("screen capture gave no answer".into()),
                }
            };
            let _ = done.send(made);
        },
    );
    // SAFETY: the block is copied and called once.
    unsafe { SCShareableContent::getShareableContentWithCompletionHandler(&handler) };
    answer
        .recv_timeout(patience)
        .map_err(|_| "screen capture did not answer".to_owned())?
        .map(|filter| filter.0)
}

pub fn open() -> Result<OpenInput, String> {
    open_within(PATIENCE)
}

/// Gives up fast, where a question from the system would hold up the recording.
pub fn open_quickly() -> Result<OpenInput, String> {
    open_within(QUICKLY)
}

fn open_within(patience: Duration) -> Result<OpenInput, String> {
    let filter = any_display(patience)?;
    let (producer, samples) = RingBuffer::new(RATE as usize * 4);
    let listener = AudioListener::new(producer);
    // SAFETY: plain values, and objects that outlive the stream they are given to.
    let stream = unsafe {
        let settings = SCStreamConfiguration::new();
        settings.setCapturesAudio(true);
        settings.setExcludesCurrentProcessAudio(true);
        settings.setSampleRate(RATE as isize);
        settings.setChannelCount(1);
        settings.setWidth(2);
        settings.setHeight(2);
        // One frame a minute is as near to none as it goes.
        settings.setMinimumFrameInterval(CMTime {
            value: 60,
            timescale: 1,
            flags: CMTimeFlags::Valid,
            epoch: 0,
        });
        let stream = SCStream::initWithFilter_configuration_delegate(
            SCStream::alloc(),
            &filter,
            &settings,
            Some(ProtocolObject::from_ref(&*listener)),
        );
        let queue = DispatchQueue::new("lc.context.desktop.meeting-audio", None);
        stream
            .addStreamOutput_type_sampleHandlerQueue_error(
                ProtocolObject::from_ref(&*listener),
                SCStreamOutputType::Audio,
                Some(&queue),
            )
            .map_err(|error| {
                format!(
                    "screen capture would not take a listener ({})",
                    error.code()
                )
            })?;
        stream
    };
    // Held from here on, so a start that is given up on is also stopped.
    let device = Stream {
        stream,
        listener,
        patience,
    };
    finish(
        |done| unsafe { device.stream.startCaptureWithCompletionHandler(Some(done)) },
        patience,
    )?;
    Ok(OpenInput {
        rate: RATE,
        samples,
        device: Box::new(device),
    })
}
