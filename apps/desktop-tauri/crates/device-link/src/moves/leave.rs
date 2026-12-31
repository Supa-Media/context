//! Back to the cloud: somewhere to put the notes, everything the cloud lacks, then the switch.
use super::diff::{next, Op};
use super::*;

const OPS: usize = 200;
const OPS_BYTES: u64 = 4 * 1024 * 1024;
/// Between two looks at storage that is still being made.
const ROOM_WAIT: Duration = Duration::from_secs(if cfg!(test) { 0 } else { 5 });

impl<D: Door> Run<'_, D> {
    pub(super) fn leaving<T>(
        &self,
        read: impl FnOnce(&mut context_engine::Engine) -> context_engine::Result<T>,
    ) -> Result<T, Stop> {
        self.device(|d| {
            let writer = d.hosted_writer(self.id)?;
            let mut engine = writer.lock().map_err(|_| Error::Forbidden)?;
            read(&mut engine)
        })
    }

    /// What is here, under the names the cloud uses, and which of the cloud's notes this Mac has ever had.
    fn here(&self) -> Result<Here, Stop> {
        let (mut items, mut known) = self.leaving(|e| Ok((e.inventory(true)?, e.known()?)))?;
        let mut local = HashMap::new();
        for item in items.iter_mut().filter(|i| i.kind == "note") {
            let id = cloud_id(&item.id);
            local.insert(id.clone(), std::mem::replace(&mut item.id, id.clone()));
            known.insert(id);
        }
        Ok((items, local, known))
    }

    /// One round: the next changes the cloud needs, made there. `None` when it has everything.
    async fn send(&self, s: &mut Session) -> Result<Option<Value>, Stop> {
        let server = self.server()?;
        let cloud = self.list().await?;
        // Remembered before they are sent: one that arrives although its answer is lost must count as ours.
        let (mac, local, known) = self.here()?;
        let found = next(&mac, &cloud, &known, &s.stuck);
        let total = mac.iter().filter(|i| i.kind == "note").count();
        s.total = total;
        if found.ops.is_empty() {
            return Ok(None);
        }
        let placed = self.leaving(|e| e.placed())?;
        let mut ops = vec![];
        let mut sent = vec![];
        let mut bytes = 0;
        for op in found.ops {
            if ops.len() == OPS || (bytes > 0 && bytes + op.size() > OPS_BYTES) {
                break;
            }
            bytes += op.size();
            let text = match &op {
                Op::Text { id, .. } | Op::Create { id, .. } => {
                    let id = local.get(id).ok_or(stop(503))?;
                    Some(self.leaving(|e| e.text(id))?)
                }
                _ => None,
            };
            let mut wire = op.wire(text);
            if let Some(id) = op.creates() {
                // One the folder's own people may read is not closed on the way.
                wire["placed"] = json!(local.get(id).is_some_and(|id| placed.contains(id)));
            }
            ops.push(wire);
            sent.push(op);
        }
        let new: Vec<&str> = sent.iter().filter_map(Op::creates).collect();
        if !new.is_empty() {
            self.leaving(|e| e.remember(new.iter().copied()))?;
        }
        let answer = self
            .ask("apply", json!({"serverId":server,"ops":ops}))
            .await?;
        let results = answer["results"]
            .as_array()
            .filter(|r| r.len() == sent.len())
            .ok_or(stop(503))?;
        let mut failed = vec![];
        let mut landed = 0;
        for (op, result) in sent.iter().zip(results) {
            if result["ok"] == true {
                landed += 1;
            } else if op.optional(&cloud) {
                // A folder that will not move or go is worked around note by note, or left empty.
                s.stuck.insert(op.id().to_owned());
                landed += 1;
            } else if result["code"] != "CHANGED" {
                failed.push(op.path(&mac, &cloud));
            }
        }
        if !failed.is_empty() {
            return Err(Stop {
                items: failed,
                ..stop(422)
            });
        }
        s.dry = if landed == 0 { s.dry + 1 } else { 0 };
        if s.dry > 3 {
            return Err(stop(409));
        }
        Ok(Some(at("copying", total - found.texts.min(total), total)))
    }

    /// Somewhere to put them. A workspace born on this Mac never had any, and making it takes some minutes. The first
    /// question of a move may begin again after a failure; the ones after it only look.
    async fn room(&self, s: &mut Session) -> Result<bool, Stop> {
        if s.room == Some(true) {
            return Ok(true);
        }
        if s.room.is_some() {
            tokio::time::sleep(ROOM_WAIT).await;
        }
        let server = self.server()?;
        let notes = self.leaving(|e| e.inventory(false))?;
        s.total = notes.iter().filter(|i| i.kind == "note").count();
        let answer = self
            .ask(
                "room",
                json!({"serverId":server,"notes":s.total,"start":s.room.is_none()}),
            )
            .await?;
        s.room = Some(answer["ready"] == true);
        Ok(answer["ready"] == true)
    }

    pub(super) async fn leave(
        &self,
        s: &mut Session,
        approval: Option<&str>,
    ) -> Result<Value, Stop> {
        if !self.room(s).await? {
            let mut waiting = at("copying", 0, s.total);
            waiting["preparing"] = json!(true);
            return Ok(waiting);
        }
        let Some(approval) = approval else {
            let progress = self.send(s).await?;
            return Ok(progress.unwrap_or_else(|| at("switching", s.total, s.total)));
        };
        // From here nobody changes a note on this Mac until the cloud has answered.
        self.device(|d| d.still(self.id, true))?;
        let same = async {
            for _ in 0..50 {
                if self.send(s).await?.is_none() {
                    return Ok(());
                }
            }
            Err(stop(409))
        };
        if let Err(why) = same.await {
            self.device(|d| d.still(self.id, false))?;
            return Err(why);
        }
        self.give_back(approval, true).await
    }

    pub(super) async fn give_back(&self, approval: &str, first: bool) -> Result<Value, Stop> {
        let server = self.server()?;
        let (mac, local, known) = self.here()?;
        let whole = digest(mac.iter().filter(|i| i.kind == "note"), false);
        // Who may read what, for the cloud's rules: its folders have ids of their own, and a note that is its owner's
        // alone here must not open there with the folder it is in.
        let placed = self.leaving(|e| e.placed())?;
        let folders: HashMap<&str, &str> = mac
            .iter()
            .filter(|i| i.kind == "folder")
            .map(|i| (i.id.as_str(), i.path.as_str()))
            .collect();
        let closed: Vec<&String> = local
            .iter()
            .filter(|(_, here)| !placed.contains(*here))
            .map(|(there, _)| there)
            .collect();
        let answer = self
            .ask(
                "return",
                json!({"serverId":server,"approval":approval,"digest":whole,"known":known,"folders":folders,"closed":closed}),
            )
            .await;
        match answer {
            Ok(_) => {
                self.device(|d| d.retire(self.id))?;
                Ok(json!({"step":"done"}))
            }
            Err(no) => {
                if settled(&no, first) {
                    self.device(|d| d.still(self.id, false))?;
                }
                Err(no.into())
            }
        }
    }
}
