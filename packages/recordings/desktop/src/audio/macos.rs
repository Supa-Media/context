//! macOS capture: the default microphone, and this Mac's own sound.
//!
//! Both are CoreAudio devices read by the same kind of callback. The system's
//! sound comes from a *process tap* (macOS 14.2 and later) wrapped in a private
//! aggregate device. That is the route that needs no Screen Recording grant;
//! macOS asks for "System Audio Recording Only" the first time instead. Older
//! Macs go through `screen_capture`.
//!
//! The tap functions are looked up at run time, never linked, because an app
//! that links them does not launch on a Mac too old to have them.

use std::ffi::{c_void, CStr};
use std::ptr::NonNull;
use std::time::{Duration, Instant};

use objc2::msg_send;
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject};
use objc2_core_audio::*;
use objc2_core_audio_types::{AudioBufferList, AudioStreamBasicDescription, AudioTimeStamp};
use objc2_core_foundation::CFDictionary;
use objc2_foundation::{NSArray, NSDictionary, NSMutableDictionary, NSNumber, NSString, NSUUID};
use rtrb::{Producer, RingBuffer};

use super::{AudioBackend, Health, InputDevice, OpenInput};
use crate::protocol::Channel;

pub struct CoreAudio;

impl AudioBackend for CoreAudio {
    fn open(&self, channel: Channel) -> Result<OpenInput, String> {
        match channel {
            Channel::Mic => open_microphone(),
            Channel::System if has_tap() => open_tap(),
            Channel::System => super::screen_capture::open(),
        }
    }

    /// A tap macOS refuses, or stops feeding, delivers zeros and no error.
    /// Somebody who already allows Context under Screen Recording can still be
    /// recorded that way. Nobody else is asked about their screen.
    fn open_other(&self, channel: Channel) -> Option<Result<OpenInput, String>> {
        (channel == Channel::System && has_tap() && super::screen_capture::allowed())
            .then(super::screen_capture::open_quickly)
    }
}

fn address(selector: u32, scope: u32) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress {
        mSelector: selector,
        mScope: scope,
        mElement: kAudioObjectPropertyElementMain,
    }
}

fn check(status: i32, doing: &str) -> Result<(), String> {
    if status == 0 {
        Ok(())
    } else {
        Err(format!("{doing} failed ({status})"))
    }
}

/// Read one fixed-size property.
///
/// # Safety
/// `T` must be the plain C type CoreAudio documents for `selector`.
unsafe fn property<T: Copy>(object: AudioObjectID, selector: u32, scope: u32) -> Result<T, String> {
    let mut address = address(selector, scope);
    let mut size = size_of::<T>() as u32;
    let mut value = std::mem::MaybeUninit::<T>::zeroed();
    let status = AudioObjectGetPropertyData(
        object,
        NonNull::from(&mut address),
        0,
        std::ptr::null(),
        NonNull::from(&mut size),
        NonNull::new_unchecked(value.as_mut_ptr().cast::<c_void>()),
    );
    check(status, "reading an audio device")?;
    if size as usize != size_of::<T>() {
        return Err("an audio device answered with the wrong size".into());
    }
    Ok(value.assume_init())
}

/// Every object id in a list property.
fn object_list(object: AudioObjectID, selector: u32) -> Result<Vec<AudioObjectID>, String> {
    let mut address = address(selector, kAudioObjectPropertyScopeGlobal);
    let mut size = 0u32;
    // SAFETY: the pointers are to live locals, and `ids` is as long as `size` says.
    unsafe {
        let status = AudioObjectGetPropertyDataSize(
            object,
            NonNull::from(&mut address),
            0,
            std::ptr::null(),
            NonNull::from(&mut size),
        );
        check(status, "listing audio objects")?;
        let mut ids = vec![0 as AudioObjectID; size as usize / size_of::<AudioObjectID>()];
        if ids.is_empty() {
            return Ok(ids);
        }
        let status = AudioObjectGetPropertyData(
            object,
            NonNull::from(&mut address),
            0,
            std::ptr::null(),
            NonNull::from(&mut size),
            NonNull::new_unchecked(ids.as_mut_ptr().cast::<c_void>()),
        );
        check(status, "listing audio objects")?;
        ids.truncate(size as usize / size_of::<AudioObjectID>());
        Ok(ids)
    }
}

fn system_u32(selector: u32) -> Option<u32> {
    // SAFETY: only asked for selectors whose value is a 32-bit id.
    let id: u32 = unsafe {
        property(
            kAudioObjectSystemObject as AudioObjectID,
            selector,
            kAudioObjectPropertyScopeGlobal,
        )
    }
    .ok()?;
    (id != 0).then_some(id)
}

fn default_input() -> Option<AudioObjectID> {
    system_u32(kAudioHardwarePropertyDefaultInputDevice)
}

fn default_output() -> Option<AudioObjectID> {
    system_u32(kAudioHardwarePropertyDefaultOutputDevice)
}

fn nominal_rate(device: AudioObjectID) -> Option<u32> {
    // SAFETY: the nominal rate is a `Float64`.
    let rate: f64 = unsafe {
        property(
            device,
            kAudioDevicePropertyNominalSampleRate,
            kAudioObjectPropertyScopeGlobal,
        )
    }
    .ok()?;
    (rate >= 1_000.0).then_some(rate.round() as u32)
}

fn is_running_somewhere(device: AudioObjectID) -> Result<bool, String> {
    // SAFETY: documented as a `UInt32`.
    let running: u32 = unsafe {
        property(
            device,
            kAudioDevicePropertyDeviceIsRunningSomewhere,
            kAudioObjectPropertyScopeGlobal,
        )?
    };
    Ok(running != 0)
}

/// Does any process but this one have `selector` set? macOS 14 and later.
fn another_process_is(selector: u32) -> Result<bool, String> {
    let me = std::process::id() as i32;
    let processes = object_list(
        kAudioObjectSystemObject as AudioObjectID,
        kAudioHardwarePropertyProcessObjectList,
    )?;
    Ok(processes.into_iter().any(|process| {
        // SAFETY: documented as a `UInt32` and a `pid_t`.
        let (running, pid) = unsafe {
            (
                property::<u32>(process, selector, kAudioObjectPropertyScopeGlobal),
                property::<i32>(
                    process,
                    kAudioProcessPropertyPID,
                    kAudioObjectPropertyScopeGlobal,
                ),
            )
        };
        running.is_ok_and(|running| running != 0) && pid.is_ok_and(|pid| pid != me)
    }))
}

/// Can this Mac hand over its own sound at all?
pub fn has_system_audio() -> bool {
    has_tap() || super::screen_capture::available()
}

pub(super) fn has_tap() -> bool {
    // SAFETY: only compared with null, never called.
    unsafe { lookup::<CreateTap>(c"AudioHardwareCreateProcessTap") }.is_some()
        && AnyClass::get(c"CATapDescription").is_some()
}

/// Is an app other than this one listening?
///
/// macOS 14 can say which process holds an input, so this app's own recording
/// is left out. Before that, the default input can only say that someone is.
pub fn microphone_in_use() -> Result<bool, String> {
    if let Ok(running) = another_process_is(kAudioProcessPropertyIsRunningInput) {
        return Ok(running);
    }
    is_running_somewhere(default_input().ok_or("there is no input device")?)
}

/// Which buffer of the callback carries what we opened.
#[derive(Clone, Copy)]
enum Pick {
    First,
    /// An aggregate lists its real device's own inputs first and the tap last,
    /// so on a headset the first buffer is the headset's microphone.
    Last,
}

struct Callback {
    samples: Producer<f32>,
    pick: Pick,
}

/// Runs on CoreAudio's real-time thread: no allocation, no locks, no logging.
unsafe extern "C-unwind" fn on_audio(
    _device: AudioObjectID,
    _now: NonNull<AudioTimeStamp>,
    input: NonNull<AudioBufferList>,
    _input_time: NonNull<AudioTimeStamp>,
    _output: NonNull<AudioBufferList>,
    _output_time: NonNull<AudioTimeStamp>,
    client: *mut c_void,
) -> i32 {
    // SAFETY: `client` is the `Callback` that `Running` keeps alive until the
    // callback has been destroyed, and only this thread touches it.
    let callback = &mut *client.cast::<Callback>();
    let list = input.as_ref();
    let count = list.mNumberBuffers as usize;
    if count == 0 {
        return 0;
    }
    let index = match callback.pick {
        Pick::First => 0,
        Pick::Last => count - 1,
    };
    // SAFETY: `mBuffers` is a C flexible array of `mNumberBuffers` entries.
    let buffer = &*list.mBuffers.as_ptr().add(index);
    let channels = buffer.mNumberChannels as usize;
    if buffer.mData.is_null() || channels == 0 {
        return 0;
    }
    let length = buffer.mDataByteSize as usize / size_of::<f32>();
    // SAFETY: a HAL input callback delivers native 32-bit floats.
    let samples = std::slice::from_raw_parts(buffer.mData.cast::<f32>(), length);
    // An interface with eight inputs has a person on one or two of them;
    // averaging all eight would bury the voice.
    let used = channels.min(2);
    for frame in samples.chunks_exact(channels) {
        let mixed = frame[..used].iter().sum::<f32>() / used as f32;
        if callback.samples.push(mixed).is_err() {
            break;
        }
    }
    0
}

/// A started callback on one device. Dropping it stops the device.
struct Running {
    device: AudioObjectID,
    proc_id: AudioDeviceIOProcID,
    callback: *mut Callback,
}

impl Running {
    fn start(
        device: AudioObjectID,
        rate: u32,
        pick: Pick,
    ) -> Result<(Self, rtrb::Consumer<f32>), String> {
        let (producer, consumer) = RingBuffer::new(rate as usize * 4);
        let callback = Box::into_raw(Box::new(Callback {
            samples: producer,
            pick,
        }));
        let mut proc_id: AudioDeviceIOProcID = None;
        // SAFETY: `callback` outlives the registration; see `Drop`.
        let status = unsafe {
            AudioDeviceCreateIOProcID(
                device,
                Some(on_audio),
                callback.cast::<c_void>(),
                NonNull::from(&mut proc_id),
            )
        };
        // Held from here on, so every early return below also cleans up.
        let running = Self {
            device,
            proc_id,
            callback,
        };
        check(status, "registering for audio")?;
        // SAFETY: the callback was just registered on this device.
        check(
            unsafe { AudioDeviceStart(device, proc_id) },
            "starting the audio device",
        )?;
        Ok((running, consumer))
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        // SAFETY: once the callback is destroyed CoreAudio cannot enter it
        // again, so the box may go.
        unsafe {
            if self.proc_id.is_some() {
                AudioDeviceStop(self.device, self.proc_id);
                AudioDeviceDestroyIOProcID(self.device, self.proc_id);
            }
            drop(Box::from_raw(self.callback));
        }
    }
}

struct Microphone {
    running: Running,
    rate: u32,
}

impl InputDevice for Microphone {
    fn health(&mut self) -> Health {
        let device = self.running.device;
        // Headphones plugged in or out, or a headset that dropped to its call
        // rate: the person means the new one.
        if default_input() != Some(device) || nominal_rate(device) != Some(self.rate) {
            return Health::Reopen;
        }
        Health::Good
    }
}

fn open_microphone() -> Result<OpenInput, String> {
    let device = default_input().ok_or("there is no input device")?;
    let rate = nominal_rate(device).ok_or("the input device has no sample rate")?;
    let (running, samples) = Running::start(device, rate, Pick::First)?;
    Ok(OpenInput {
        rate,
        samples,
        device: Box::new(Microphone { running, rate }),
    })
}

type CreateTap = unsafe extern "C-unwind" fn(*const AnyObject, *mut AudioObjectID) -> i32;
type DestroyTap = unsafe extern "C-unwind" fn(AudioObjectID) -> i32;

/// A function CoreAudio may or may not have.
///
/// # Safety
/// `F` must be the C signature of the function called `name`.
unsafe fn lookup<F: Copy>(name: &CStr) -> Option<F> {
    const { assert!(size_of::<F>() == size_of::<*mut c_void>()) };
    let found = libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr());
    (!found.is_null()).then(|| std::mem::transmute_copy(&found))
}

struct Tap {
    id: AudioObjectID,
    destroy: DestroyTap,
}

impl Drop for Tap {
    fn drop(&mut self) {
        // SAFETY: made by the matching create call.
        unsafe { (self.destroy)(self.id) };
    }
}

struct Aggregate(AudioObjectID);

impl Drop for Aggregate {
    fn drop(&mut self) {
        // SAFETY: made by the matching create call.
        unsafe { AudioHardwareDestroyAggregateDevice(self.0) };
    }
}

/// Fields drop in this order: the callback, then the device, then the tap.
struct SystemTap {
    _running: Running,
    aggregate: Aggregate,
    _tap: Tap,
    output: AudioObjectID,
    rate: u32,
}

impl InputDevice for SystemTap {
    fn health(&mut self) -> Health {
        if default_output() != Some(self.output)
            || nominal_rate(self.aggregate.0) != Some(self.rate)
        {
            return Health::Reopen;
        }
        Health::Good
    }

    fn others_playing(&mut self) -> bool {
        another_process_plays()
    }
}

/// Is another app playing? Before macOS 14 nobody can say, and the answer is no.
pub(super) fn another_process_plays() -> bool {
    another_process_is(kAudioProcessPropertyIsRunningOutput).unwrap_or(false)
}

/// This process as CoreAudio names it, so the tap leaves our own sounds out.
fn own_process() -> Option<AudioObjectID> {
    let me = std::process::id() as i32;
    let mut address = address(
        kAudioHardwarePropertyTranslatePIDToProcessObject,
        kAudioObjectPropertyScopeGlobal,
    );
    let mut object: AudioObjectID = 0;
    let mut size = size_of::<AudioObjectID>() as u32;
    // SAFETY: the qualifier is a `pid_t` and the answer an `AudioObjectID`.
    let status = unsafe {
        AudioObjectGetPropertyData(
            kAudioObjectSystemObject as AudioObjectID,
            NonNull::from(&mut address),
            size_of::<i32>() as u32,
            std::ptr::from_ref(&me).cast::<c_void>(),
            NonNull::from(&mut size),
            NonNull::from(&mut object).cast::<c_void>(),
        )
    };
    (status == 0 && object != 0).then_some(object)
}

fn device_uid(device: AudioObjectID) -> Result<Retained<NSString>, String> {
    // SAFETY: the uid is a `CFString` the caller owns, and `NSString` is the
    // same object.
    unsafe {
        let uid: *mut NSString = property(
            device,
            kAudioDevicePropertyDeviceUID,
            kAudioObjectPropertyScopeGlobal,
        )?;
        Retained::from_raw(uid).ok_or_else(|| "the output device has no uid".into())
    }
}

fn dictionary(
    entries: &[(&CStr, &AnyObject)],
) -> Retained<NSMutableDictionary<NSString, AnyObject>> {
    let made = NSMutableDictionary::new();
    for (key, value) in entries {
        let key = NSString::from_str(&key.to_string_lossy());
        // SAFETY: an `NSString` key and any object value are what this holds.
        let _: () = unsafe { msg_send![&*made, setObject: *value, forKey: &*key] };
    }
    made
}

fn open_tap() -> Result<OpenInput, String> {
    // SAFETY: the signatures are those of AudioHardwareTapping.h.
    let (create, destroy) = unsafe {
        (
            lookup::<CreateTap>(c"AudioHardwareCreateProcessTap"),
            lookup::<DestroyTap>(c"AudioHardwareDestroyProcessTap"),
        )
    };
    let (Some(create), Some(destroy), Some(class)) =
        (create, destroy, AnyClass::get(c"CATapDescription"))
    else {
        return Err("recording system audio needs macOS 14.2 or later".into());
    };

    let ourselves: Vec<Retained<NSNumber>> =
        own_process().map(NSNumber::new_u32).into_iter().collect();
    let ourselves = NSArray::from_retained_slice(&ourselves);
    let uuid = NSUUID::new();
    // SAFETY: the selectors and argument types are those of CATapDescription.h.
    let description: Retained<AnyObject> = unsafe {
        let allocated: Allocated<AnyObject> = msg_send![class, alloc];
        let description: Retained<AnyObject> =
            msg_send![allocated, initMonoGlobalTapButExcludeProcesses: &*ourselves];
        let _: () = msg_send![&*description, setUUID: &*uuid];
        // Private: no other app sees it. Unmuted by default: the call still plays.
        let _: () = msg_send![&*description, setPrivate: true];
        description
    };
    let mut id: AudioObjectID = 0;
    // SAFETY: a live description and a live out pointer.
    check(
        unsafe { create(&*description, &mut id) },
        "tapping system audio",
    )?;
    let tap = Tap { id, destroy };

    let output = default_output().ok_or("there is no output device")?;
    let output_uid = device_uid(output)?;
    let yes = NSNumber::new_bool(true);
    let no = NSNumber::new_bool(false);
    let sub_device = dictionary(&[(kAudioSubDeviceUIDKey, &output_uid)]);
    let sub_tap = dictionary(&[
        (kAudioSubTapUIDKey, &uuid.UUIDString()),
        (kAudioSubTapDriftCompensationKey, &yes),
    ]);
    let aggregate_uid =
        NSString::from_str(&format!("lc.context.desktop.tap.{}", uuid.UUIDString()));
    let settings = dictionary(&[
        (
            kAudioAggregateDeviceNameKey,
            &NSString::from_str("Context meeting audio"),
        ),
        (kAudioAggregateDeviceUIDKey, &aggregate_uid),
        (kAudioAggregateDeviceMainSubDeviceKey, &output_uid),
        (kAudioAggregateDeviceIsPrivateKey, &yes),
        (kAudioAggregateDeviceIsStackedKey, &no),
        (kAudioAggregateDeviceTapAutoStartKey, &yes),
        (
            kAudioAggregateDeviceSubDeviceListKey,
            &NSArray::from_retained_slice(&[sub_device]),
        ),
        (
            kAudioAggregateDeviceTapListKey,
            &NSArray::from_retained_slice(&[sub_tap]),
        ),
    ]);
    let settings: &NSDictionary<NSString, AnyObject> = &settings;
    let mut device: AudioObjectID = 0;
    // SAFETY: `NSDictionary` and `CFDictionary` are the same object.
    let status = unsafe {
        let settings = &*std::ptr::from_ref(settings).cast::<CFDictionary>();
        AudioHardwareCreateAggregateDevice(settings, NonNull::from(&mut device))
    };
    check(status, "making the system audio device")?;
    let aggregate = Aggregate(device);

    // A new aggregate settles a moment after it is made.
    let asked = Instant::now();
    let rate = loop {
        if let Some(rate) = nominal_rate(device) {
            break rate;
        }
        if asked.elapsed() > Duration::from_secs(1) {
            // SAFETY: the tap's format is an `AudioStreamBasicDescription`.
            let format: AudioStreamBasicDescription = unsafe {
                property(
                    tap.id,
                    kAudioTapPropertyFormat,
                    kAudioObjectPropertyScopeGlobal,
                )?
            };
            break format.mSampleRate as u32;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let (running, samples) = Running::start(device, rate, Pick::Last)?;
    let device = SystemTap {
        _running: running,
        aggregate,
        _tap: tap,
        output,
        rate,
    };
    Ok(OpenInput {
        rate,
        samples,
        device: Box::new(device),
    })
}
