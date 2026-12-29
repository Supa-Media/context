//! Record to the encrypted queue without wiring a frame handler in each app.
use crate::audio::{system_backend, Recorder, RecorderEvent, RecorderSink, Summary, Timing};
use crate::protocol::Channel;
use crate::spool::{AudioKey, Piece, Spool, Timestamp};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

pub enum Event {
    Saved(Piece),
    StorageError(std::io::Error),
    Input(RecorderEvent),
}

pub type Listener = Arc<dyn Fn(Event) + Send + Sync>;

fn writer(session: String, queue: Arc<Spool>, notify: Listener) -> RecorderSink {
    let positions = Mutex::new(HashMap::new());
    Arc::new(move |event| {
        let checkpoint = matches!(event, RecorderEvent::Checkpoint(_));
        let frame = match event {
            RecorderEvent::Checkpoint(frame) | RecorderEvent::Frame(frame) => frame,
            other => return notify(Event::Input(other)),
        };
        let mut positions = positions.lock().unwrap();
        let next = positions.entry(frame.channel).or_insert(0);
        let piece = Piece::of(&session, *next, &frame);
        let metadata = Timestamp::default();
        let result = if checkpoint {
            queue.checkpoint(&piece, &frame.data, &metadata)
        } else {
            *next += 1;
            queue.keep(&piece, &frame.data, &metadata)
        };
        drop(positions);
        match result {
            Err(error) => notify(Event::StorageError(error)),
            Ok(()) if !checkpoint => notify(Event::Saved(piece)),
            Ok(()) => {}
        }
    })
}

/// Use a private directory and key for one account and workspace. Construct once
/// after acquiring exclusive access, before starting any capture in that directory.
pub struct Capture {
    recorder: Recorder,
    pub queue: Arc<Spool>,
}

impl Capture {
    pub fn new(directory: &Path, key: AudioKey) -> Self {
        let queue = Arc::new(Spool::new(directory, true, key));
        queue.recover_tails();
        Self {
            queue,
            recorder: Recorder::new(system_backend(), Timing::default()),
        }
    }

    /// Start off the main thread because microphone authorization can block.
    /// Supply a fresh ID. Callbacks run on the capture thread, so send events
    /// to a worker and perform transcription and control operations there.
    pub fn start(
        &mut self,
        id: &str,
        channels: &[Channel],
        notify: Listener,
    ) -> Result<Vec<Channel>, String> {
        if self.recorder.capturing()
            || self.queue.about(id).is_some()
            || !self.queue.waiting(id).is_empty()
        {
            return Err("Recording already exists or capture is active".into());
        }
        if channels.is_empty() {
            return Err("Choose an audio input".into());
        }
        if channels.contains(&Channel::Mic)
            && !crate::permissions::ensure_microphone(&crate::permissions::SystemPermissions)
        {
            return Err("Microphone permission required".into());
        }
        self.queue.require_key().map_err(|e| e.to_string())?;
        self.queue
            .describe(id, &Timestamp::default())
            .map_err(|e| e.to_string())?;
        let sink = writer(id.to_owned(), self.queue.clone(), notify);
        self.recorder.start_with_engine(channels, sink, true)
    }

    pub fn pause(&self) {
        self.recorder.pause();
    }
    pub fn resume(&self) {
        self.recorder.resume();
    }
    pub fn stop(&self) -> Summary {
        self.recorder.stop()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::AudioFrame;

    #[test]
    fn voice_note_recovers_complete_and_interrupted_audio_without_meetings() {
        let root = tempfile::tempdir().unwrap();
        let open = || Capture::new(root.path(), Arc::new(|| Some([7; 32])));
        let capture = open();
        let sink = writer("voice-1".into(), capture.queue.clone(), Arc::new(|_| {}));
        let frame = AudioFrame {
            channel: Channel::Mic,
            at_ms: 0,
            duration_ms: 300,
            mime_type: "audio/wav",
            data: vec![1, 2],
        };
        sink(RecorderEvent::Checkpoint(frame.clone()));
        sink(RecorderEvent::Frame(frame.clone()));
        sink(RecorderEvent::Checkpoint(AudioFrame {
            at_ms: 300,
            data: vec![3],
            ..frame
        }));
        drop(sink);
        drop(capture);
        let next = open();
        let pieces = next.queue.waiting("voice-1");
        assert_eq!(pieces.len(), 2);
        assert_eq!(next.queue.read(&pieces[0]).unwrap(), vec![1, 2]);
        assert_eq!(next.queue.read(&pieces[1]).unwrap(), vec![3]);
    }
}
