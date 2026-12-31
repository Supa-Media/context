//! Back to the cloud: somewhere to put the notes, everything the cloud lacks, then the switch.
use super::diff::{next, Op};
use super::files::{encode, PIECE, STEP};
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
        for item in items.iter_mut().filter(|i| i.kind != "folder") {
            let id = match item.kind.as_str() {
                "attachment" => item.id.clone(),
                _ => cloud_id(&item.id),
            };
            local.insert(id.clone(), std::mem::replace(&mut item.id, id.clone()));
            known.insert(id);
        }
        Ok((items, local, known))
    }

    /// One round: the next changes the cloud needs, made there. `None` when it has everything.
    async fn send(&self, s: &mut Session) -> Result<Option<Value>, Stop> {
        let server = self.server()?;
        let cloud = self.list(Some(&server)).await?;
        // Remembered before they are sent: one that arrives although its answer is lost must count as ours.
        let (mac, local, known) = self.here()?;
        let found = next(&mac, &cloud, &known, &s.stuck);
        let total = mac.iter().filter(|i| i.kind != "folder").count();
        s.total = total;
        if found.ops.is_empty() {
            return Ok(None);
        }
        if matches!(found.ops[0], Op::File { .. }) {
            let went = self.send_files(&server, &found.ops, &local).await?;
            return Ok(Some(at(
                "copying",
                total - (found.texts - went).min(total),
                total,
            )));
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

    /// The next few files, or the next piece of a big one, and how many landed whole. The gateway says how much of one
    /// it has, so a move that stopped carries on from there, and gives its new version once it has checked it.
    async fn send_files(
        &self,
        server: &str,
        ops: &[Op],
        local: &HashMap<String, String>,
    ) -> Result<usize, Stop> {
        let placed = self.leaving(|e| e.placed())?;
        let (mut landed, mut bytes) = (0, 0);
        for op in ops {
            let Op::File {
                id,
                path,
                kind,
                new,
            } = op
            else {
                break;
            };
            if bytes >= STEP {
                break;
            }
            let here = local.get(id).ok_or(stop(503))?;
            let unsendable = || Stop {
                items: vec![path.clone()],
                ..stop(422)
            };
            let whole = self.leaving(|e| e.outgoing(here, kind)).map_err(|why| {
                if why.status == 400 {
                    unsendable()
                } else {
                    why
                }
            })?;
            if *new {
                // Remembered before it is sent: one that arrives although its answer is lost must count as ours.
                self.leaving(|e| {
                    e.remember([id.as_str()].into_iter())?;
                    e.sent(here, "", "")
                })?;
            }
            let hash = context_engine::files::hash(&whole);
            let mut sent = 0;
            // A file in one piece is simply sent. A bigger one is asked after first.
            let mut asking = whole.len() > PIECE;
            loop {
                let piece = if asking {
                    &[][..]
                } else {
                    &whole[sent..whole.len().min(sent + PIECE)]
                };
                let mut body = json!({"serverId":server,"hash":hash,"size":whole.len(),"at":sent,"data":encode(piece)});
                if kind == "attachment" {
                    body["attachment"] = json!(id);
                } else {
                    body["id"] = json!(id);
                    body["path"] = json!(path);
                    body["placed"] = json!(placed.contains(here));
                }
                let answer = match self.ask("send", body).await {
                    // It came broken and nothing of it was kept: the next step starts it again.
                    Err(No::Refused { code, .. }) if code == "DAMAGED" => return Err(stop(503)),
                    Err(No::Refused {
                        code,
                        message: None,
                    }) if code != "FORBIDDEN" => return Err(unsendable()),
                    answer => answer?,
                };
                bytes += piece.len();
                if let Some(etag) = answer["etag"].as_str() {
                    self.leaving(|e| e.sent(here, &hash, etag))?;
                    landed += 1;
                    break;
                }
                let have = answer["have"].as_u64().ok_or(stop(503))? as usize;
                if have >= whole.len() || (!asking && have <= sent) {
                    return Err(stop(503));
                }
                (sent, asking) = (have, false);
                if bytes >= STEP {
                    return Ok(landed);
                }
            }
        }
        Ok(landed)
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
            for _ in 0..500 {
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
        let whole = digest(mac.iter().filter(|i| i.kind != "folder"), false);
        // Who may read what, for the cloud's rules: its folders have ids of their own, and a place that is its owner's
        // alone here, a folder too, must not open there with the folder it is in.
        let placed = self.leaving(|e| e.placed())?;
        let folders: HashMap<&str, &str> = mac
            .iter()
            .filter(|i| i.kind == "folder")
            .map(|i| (i.id.as_str(), i.path.as_str()))
            .collect();
        let closed: Vec<&str> = local
            .iter()
            .filter(|(_, here)| !placed.contains(*here))
            .map(|(there, _)| there.as_str())
            .chain(folders.keys().copied().filter(|id| !placed.contains(*id)))
            .collect();
        let answer = self
            .ask(
                "return",
                json!({"serverId":server,"approval":approval,"digest":whole,"known":known,"folders":folders,"closed":closed,"files":true,"first":first}),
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
