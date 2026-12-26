//! An answer whose website gave no length, as Context hands it over when asked to: pieces, each after its length in four
//! bytes, and a length of nothing at its end. Without that end it was cut, however whole the connection makes it look.

use hyper::body::{Body, Bytes, Frame};
use std::io;
use std::pin::Pin;
use std::task::{ready, Context, Poll};

/// How this runner asks for one, and how Context says that this is one.
pub(super) const HEADER: &str = "x-context-ending";
pub(super) const PIECES: &str = "pieces";

pub(super) struct Pieces {
    from: reqwest::Body,
    /// What has arrived and is not read yet.
    held: Bytes,
    /// The length being read, and how many of its bytes have come.
    length: [u8; 4],
    read: usize,
    /// How much of this piece is still to come.
    left: usize,
    ended: bool,
}

impl Pieces {
    pub(super) fn new(from: reqwest::Body) -> Self {
        Self {
            from,
            held: Bytes::new(),
            length: [0; 4],
            read: 0,
            left: 0,
            ended: false,
        }
    }

    /// The next of the answer's own bytes in what is held, if there are any.
    fn next(&mut self) -> Option<Bytes> {
        while !self.held.is_empty() && !self.ended {
            if self.left > 0 {
                let piece = self.held.split_to(self.left.min(self.held.len()));
                self.left -= piece.len();
                return Some(piece);
            }
            self.length[self.read] = self.held.split_to(1)[0];
            self.read += 1;
            if self.read == self.length.len() {
                self.read = 0;
                self.left = u32::from_be_bytes(self.length) as usize;
                self.ended = self.left == 0;
            }
        }
        None
    }
}

impl Body for Pieces {
    type Data = Bytes;
    type Error = Box<dyn std::error::Error + Send + Sync>;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        loop {
            if let Some(piece) = self.next() {
                return Poll::Ready(Some(Ok(Frame::data(piece))));
            }
            if self.ended {
                return Poll::Ready(None);
            }
            match ready!(Pin::new(&mut self.from).poll_frame(cx)) {
                Some(Ok(frame)) => self.held = frame.into_data().unwrap_or_default(),
                Some(Err(e)) => return Poll::Ready(Some(Err(e.into()))),
                None => return Poll::Ready(Some(Err(io::Error::other("cut short").into()))),
            }
        }
    }
}
