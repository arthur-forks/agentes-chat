# An app's files, measured

Throwaway measurements for ADR 0415 (App files): whether a workspace app's files work as they were chosen, and what they
cost. Nothing here is product code. Where a rule failed as written, a changed one was tried and is reported apart from it.

## The verdicts

| Decision | Stands as written? | The number it suggests | How sure |
| --- | --- | --- | --- |
| Bytes move as streams through the App sandbox (0415 §3) | Yes. 256 MiB written in 1.6 to 2.2 s and read in 1.0 to 1.2 s. App process at most 185 MB, supervisor 51, server 153 | Keep 256 MiB | High for the shape; the supervisor and routes are stand-ins |
| The body of a `write` is a stream or an outside answer (0415 §3) | **No.** With no length told, a source that breaks stores half a file and answers 200, on both stores, every time | An end mark sent by the platform's `write` | High: 5 of 5 in every case, and the mark held in every case |
| A cut leaves no half file: app, supervisor or server killed | Yes, on a folder, a bucket and PostgreSQL. A killed server leaves litter that nothing reads | Sweep parts and unfinished uploads | High for a killed process. Power loss not tried |
| "The App sandbox closes that call's connection. It alone stops" (0402 §8) | **No, for a body under way:** it runs to its end and is stored | The server ends what the call had open (0402 §6), which held | High |
| `read` with `bytes()` and `text()` (0415 §3) | **Needs a limit.** 100 MiB makes the process 303 to 353 MB and 256 MiB 617 to 702 MB, outside V8's heap; the watch kills at 384 | Refuse over 50 MiB (186 to 230 MB) | Medium: one run each |
| A file sent out: does the body pass through code, or does the server put it in? (0415, "Not decided here") | **Both work.** 99 MiB: as a stream 0.37 s and 3 MB in the app; named by code 0.27 s and nothing | A helper that names the file; streams stay possible | High |
| The outbound guard (0408) | **Needs a change:** it takes only whole bytes, so the server grew by 262 MB for 99 MiB. Passing the pieces on: 20 MB, at most 76 | Pass the body on as it comes | High |
| One outbound request carries 100 MiB (0408, 0413) | Yes, but not a *file* of 100 MiB: the form adds 255 bytes | 101 MiB for the body | High |
| A zip of 30 files of 30 MB, at most 1 GiB (0415 §3) | Yes. 2 to 4 s on a folder, 5 to 8 s on a bucket, server at most 56 MB more (129 with 4 parts at once) | Keep 1 GiB, stored and not compressed | High |
| Does the pack need the large form (zip64)? | Not `pack`. **Yes for "download an app's files, whole"** (0415 §11): past 4 GB the plain form is broken without an error | zip64 for §11; at most 65,535 files in a `pack` | High |
| A copy inside the store | It moves bytes, except on a file system that shares blocks. 256 MiB: 64 ms on ext4, 1 ms on XFS, 1.8 s on a bucket, none of it through the server | None | High; one bucket software |
| A thumbnail in the sealed frame as `blob:` (0415 §5, 0410) | **Only if the frame makes the address.** One made by the host shows in no browser. A Blob handed over shows in 1 to 8 ms on Linux and 2 to 24 in Safari | Hand the Blob | High: Chrome, Edge, Chromium, Firefox, WebKit and the real Safari |
| "Open" and "Download" done by the host | Yes, after a click in the frame. 256 MiB came down whole | None | High for the five on Linux. In Safari only Open was tried |
| The File picker, 256 MiB | Yes. 50 and 256 MiB, server at most 45 MB more, a tab closed halfway leaves the old file | Keep | High for the five on Linux. In Safari only the upload itself, from a file made in the page |
| What a person pastes goes to the host | Yes, but **not within a message of 64 KB** (0410): an ordinary screenshot was 977,546 bytes | Files outside that limit, held to the picker's | High for a paste, not tried in Safari. A drop was a scripted event |
| What browsers record, and Opus in Ogg (0415 §5) | Opus in Ogg plays to the end in all of them. Unasked, Chrome and Edge record WebM with Opus, Firefox Ogg with Opus, Safari MP4 with AAC | Ask for a type by name; take the length while recording | High for the six; no phone |
| A Visit's download refused from its size "before any of it moves" (0411 §11) | **Half.** With the length told, stopped 8 to 18 ms after the click with 2 to 10 MiB sent. Without it, 268 to 400 MiB reached the computer first, and the file stayed there | Refused before it goes to the server, and removed from the computer | High |
| A Visit's download sent as a stream | Yes. 256 MiB sent on in 1.6 s to a folder and 2.6 s to a bucket, the sender at 12 MB, the server 53 MB more. A sender killed halfway leaves the old file | None | High; the network was one machine |
| `screenshot` and `pdf` as files | Yes. 50 ms and 182 KB for a window, 60 ms for a PDF of 14 pages | None | Medium: Chrome's own commands, not the runner's |
| A delete kept 7 days, and a restore (0415 §10) | Yes, by a mark on the file's row: 10,000 files in about 50 ms on either store. By moving bytes a bucket takes 8 s | A mark, never a move | High |
| A file of 8 MiB in PostgreSQL (0415 §13) | Yes. 166 ms, the server grew by 106 MB (13 times the file) | Keep 8 MiB with today's store. In rows of 1 MiB, 256 MiB cost 1 MB | High |
| A file over 256 MiB refused from its size (0415 §13) | Yes: 3 to 5 ms, no byte read. With no size told, stopped at the line with nothing left | Keep | High |

**Found on the way, in the product as it is:** the folder store's `put` writes in place. With the server killed in the middle it
left half a file 10 times of 10, which `get()` hides and `stream()` serves. The streaming write tried here (a file beside it, then
a rename) does not.

## Where the numbers come from

- **Machines.** GitHub's `ubuntu-24.04` runners: 4 CPUs, 16 GB, ext4, kernel 7.0. The Safari group ran on
  `macos-15`. The runners are not all the same processor, so compare rows inside one group's output, and take a
  difference under about a third between two groups as nothing.
- **Runs.** Each timing is 5 or 7 runs, written as median (least to most). Where fewer were made, the row says so.
- **Memory.** Read from the machine and never by the process itself. "Peak" is PSS read every 20 ms. "Grew" is the
  kernel's own high-water mark over what the process had at rest, so nothing between two readings is missed. The high-water
  mark counts file pages too, so read "grew" as an upper bound. No row is a sum of RSS.
- **What is real.** workerd 1.20261209.1 behind the launcher with every kernel rule on, V8's heap at 192 MB; the
  product's image of 22 December 2026, its Bun, its outbound guard and its PostgreSQL file store; MinIO as the bucket;
  PostgreSQL 18.6.
- **What is a stand-in.** The supervisor (tried two ways: bytes from socket to socket, "copy", and requests through an
  HTTP server, "http"), the server's routes, the streaming write, the zip writer, the outside service and the portal.
- **The road of a byte.** App code, a Unix socket, the supervisor, TCP, the server, the store. Everything ran on one
  machine, so no network was in the way: the times are the software's own.

## The runs

All on GitHub's machines, from this branch, on 22 December 2026:

| Run | Groups whose output is in `out/` |
| --- | --- |
| 51000005845 | streams, shapes, cut (but cut-today), send |
| 51001575054 | limits, copy, copy-xfs, pg, cut-today |
| 51003529385 | pack-bucket |
| 51003647673 | pack-folder, days |
| 51005538571 | the frame on Linux, visit |
| 51007262682 | the frame in Safari |

Earlier runs of a group failed or were canceled for faults of these scripts: the zip on a bucket could not be read back past the limit of one
file, and a page's own script had a mistake. Their timings were like the ones here.

## The numbers

### Streams through the App sandbox

Supervisor "copy", 7 runs, in ms:

| | Folder | Bucket |
| --- | --- | --- |
| Write 100 MiB | 531 (211 to 623) | 847 (792 to 860) |
| Read 100 MiB | 470 (458 to 507) | 394 (378 to 412) |
| Write 256 MiB | 1,612 (1,556 to 1,736) | 2,157 (2,147 to 2,174) |
| Read 256 MiB | 1,197 (1,160 to 1,209) | 1,010 (977 to 1,050) |

Memory at 256 MiB, both stores and both supervisors:

| Process | Peak while writing | Peak while reading | Grew by, at most |
| --- | --- | --- | --- |
| The app | 177 to 185 MB | 133 to 185 MB | 46 MB, on its first big write |
| The supervisor | 33 to 51 MB | 26 to 46 MB | 21 MB |
| The server | 103 to 153 MB | 74 to 118 MB | 53 MB writing, 4 MB reading |

- A fresh app process is at 80 MB, so big files leave it about 100 MB larger, under the 384 MB watch. In the longest group
  it settled at 278 MB after some fifty big writes. It does not depend on the size of one file.
- **One side slow** (64 MiB a second): nothing piles up. The server grew by at most 47 MB, the supervisor by 26 MB.
- **A piece is 4 KiB** when code reads with `for await`. Reading into a buffer of 64 KiB took 256 MiB in 294 ms where
  `for await` took 1,197 ms (folder).
- **A bucket takes parts.** 8 MiB one at a time: 2,157 ms. Four at once: 768 ms, and the server grew by 96 MB in place of
  about 30.
- **A file held whole by code** (`bytes()`, or a `write` from bytes; one run each) is outside V8's heap, so the heap's limit
  does not see it: 50 MiB made a process of 186 to 230 MB, 100 MiB 303 to 353 MB, 256 MiB 617 to 702 MB. The watch at 384 MB
  was not running here, and would have killed the last.

### The 256 MiB limit

- Size told: refused in 3 to 5 ms, no byte read, the old file kept, nothing left.
- Size not told: stopped when 256.0 to 257.3 MiB had come, `message_too_large`, the old file kept, nothing left.
- 256 MiB exactly goes through.

### Cut in the middle

256 MiB, 5 cuts each over an existing file and 5 at a new path, on each store and through each supervisor.

| What happened | Length told | Length not told |
| --- | --- | --- |
| The code gives up, or its source breaks | old file kept, the code gets an error | **half a file stored, the code gets 200** |
| The app's process, the supervisor or the server is killed | old file kept | old file kept |
| The call's time is up, only its connection closed | **the write can go on and finish** | old file kept in these runs |
| The same, and the server ends what the call had open | old file kept, nothing left | old file kept, nothing left |

- **Why half a file is stored.** When a body has no length and its source breaks, workerd closes the message as if it were
  complete. The server cannot tell it from a whole one. It is the same with and without the launcher's key.
- **An outside answer as the body** (`write(path, response)`) that breaks off after half: half a file and a 200, 5 of 5, even
  where the service told the length. The length had not reached the code.
- **Changed rule: an end mark.** The platform's `write` reads the source itself, and sends a random mark after the last byte
  only when the source ended well. The server keeps the last bytes back until it sees the mark. Every cut then left the old
  file (5 of 5, with and without a length, both supervisors), and every whole body was stored. It cannot help where the code
  itself closes its stream early: that is a file as the code made it.
- **Killing the server leaves litter:** a `.part` file on a folder, an unfinished multipart upload on a bucket, one for each
  write under way. Neither reads as a file. Something has to sweep them.
- **Cutting off a call does not stop its body.** After the caller's socket was gone, workerd went on making the body to its end
  (32 of 32 MiB). Small requests did stop. So the write stops only because the server ends what the call opened.
- **A read cut in the middle** gave the code an error in 60 of 60 cuts, never a short file that looks whole.
- **Today's `put` on a folder** writes in place. Killed in the middle it left half a file 10 times of 10: `get()` says there
  is none, because the `.type` file is missing, and `stream()` hands the half out.

### A file sent to an outside service

A multipart form, 7 runs. Memory is what the process grew by, the median. Folder, supervisor "copy":

| Way | 50 MiB | 99 MiB | App | Server, at 99 MiB |
| --- | --- | --- | --- | --- |
| Through code as a stream, the guard passing it on (changed) | 176 ms | 365 ms | 0 to 3 MB | 20 MB, at most 76 in any group |
| Named by code, the server puts it in (changed) | 141 ms | 265 ms | 0 MB | 18 MB |
| Through code as a stream, the guard as it is today | 263 ms | 527 ms | 0 MB | 262 MB, peak 540 |
| `FormData` with the file as a `Blob` | 436 ms | 786 ms | **309 MB, peak 390** (bucket: 401, peak 471) | 94 MB |

- **The guard as it is** (`publicHttpsFetch`) takes only strings and bytes, so the server must hold the body whole. Handing the
  request its pieces as they come kept every check and needed about 10 lines.
- `Content-Length` survives when code tells it. Without it the body goes out chunked, and a service that wants a length
  answers 411, which code sees as "Network connection lost".
- **A file of exactly 100 MiB does not fit** a body of 100 MiB: the form adds 255 bytes.
- **The app killed in the middle:** the streamed form breaks off and the service sees it (12 of 12). Where the server puts the
  file in, the service still gets the whole file (6 of 6): a killed Step may have sent it.
- A slow service (48 MiB a second) made nobody hold more than 36 MB.

### The pack

30 files of 30 MB (900,003,742 bytes of zip), 5 runs. "Folder" and "bucket" are the store both the files and the zip are in.

| | Folder | Bucket |
| --- | --- | --- |
| Stored as they are | 2,665 ms (2,013 to 3,580) | 7,339 ms (7,194 to 7,884) |
| Stored, 4 parts at once | | 4,928 ms (4,851 to 5,043) |
| Deflated, level 1 | 10,755 ms, and 5% larger | |
| Deflated, level 6 | 21,123 ms | |
| The server grew by, at most | 45 MB | 56 MB, 129 with 4 parts |

- The server never paused for more than 21 ms.
- **900 MB does not need the large-archive form (zip64), and a pack held to 1 GiB never needs it for its size.**
- **Just over the line** (145 entries, 4.35 GB) with the large form: 13.4 s on a folder (3 runs) and 35.1 s on a bucket (one), and Python and `unzip` read every
  checksum right. Without it the zip is written with no error and is broken: Python finds a bad entry, `unzip` refuses.
- **70,000 small files:** the plain form counts to 65,535. Python and `unzip` read both forms whole, because they go by the
  directory's size, but the product's own reader refuses more than 65,535 entries.
- A pack past 1 GiB is refused, and nothing is left.
- These files do not shrink, so deflate cost 4 to 8 times the time and saved nothing. Its gain on text was not measured.

### A copy inside the store

7 runs. "On the disk" is what the disk gained.

| | 100 MiB | 256 MiB | On the disk | Through the server |
| --- | --- | --- | --- | --- |
| Folder on ext4 | 26 ms | 64 ms | all of it | the kernel copies, no server memory |
| Folder on XFS | 1 ms | 1 ms | 0 | nothing: the blocks are shared |
| Folder, a second name (hard link) | 1 ms | 1 ms | 0 | nothing |
| Bucket, `CopyObject` | 729 ms | 1,790 ms | all of it | 0 bytes |
| Bucket, the server carries it | 949 ms | 2,465 ms | all of it | twice the file |
| Bucket to folder | 529 ms | 1,593 ms | all of it, by its nature | once the file |

- Bun's plain `copyFile` shares blocks by itself where the file system can. No flag was needed.
- A hard link is a reference on any file system, and is safe only while no file is ever written in place. Today's `put`
  writes in place, so a hard link beside it would change both.

### A delete kept 7 days

10,000 files of 10 KB, 7 runs, in ms:

| | Folder | Bucket |
| --- | --- | --- |
| Delete by a mark on the file's row | 44 (42 to 51) | 44 (43 to 52) |
| Restore by the row | 66 (65 to 73) | 67 (65 to 77) |
| Delete by moving the bytes | 233 (230 to 236) | 7,225 (7,097 to 7,626) |
| Restore by moving them back | 232 (231 to 242) | 7,228 (7,093 to 7,583) |
| One file of 256 MiB, moved | 0.1 | 838 (647 to 1,005) |
| The 7 days are over: bytes and rows removed | 130 (128 to 287) | 2,009 (1,977 to 2,029) at 1,000 a request |

- On a table PostgreSQL had no statistics for yet, the same restore took 3.5 s at the median. Once it had them, 66 ms. It is the
  query's plan, and an `analyze` after a large change settles it.
- By the row no byte moves, so the cost of the 7 days is the space: 10,000 files kept their 100,000,000 bytes, outside the
  count. On a bucket each moved file is a copy and a delete, so the mark is the only cheap way there.
- **An app with 1,000,000 files** (rows alone): 290 MiB of table and indexes, 304 bytes a file. Summing the bytes in use 71 ms,
  a page of 1,000 from the middle 0.7 ms, a prefix of 111,000 files deleted in 0.7 s and restored in 1.1 s, every file deleted in 7.3 s
  and restored in 11.4 s. That is one long transaction, so a `deletePrefix` that large should go in batches.

### PostgreSQL as the store

The product's own store (base64 text in one row), 7 runs. The server's memory:

| File | Write | Read | Grew by, writing | Peak |
| --- | --- | --- | --- | --- |
| 8 MiB | 166 ms (164 to 179) | 44 ms (29 to 48) | 106 MB (101 to 117) | 256 MB (216 to 309) |
| 32 MiB | 729 ms | 194 ms | 427 MB (117 to 482) | 763 MB |
| 64 MiB | 1,581 ms | 281 ms | 811 MB (780 to 959) | 1,182 MB, up to 1,535 |
| Eight of 8 MiB at once | 1,092 ms | 170 ms | 381 MB (229 to 497) | 661 MB, up to 792 |

- 8 MiB adds 11.1 MiB to the table and 11.4 MiB to the write-ahead log. The server's longest pause was 51 ms, at 64 MiB 476 ms.
- 256 MiB in one row did go in (9.1 s) and out. What bounds the file is the server's memory, not PostgreSQL.
- **Changed: the same bytes in rows of 1 MiB, in one transaction.** 8 MiB: 70 ms, the server grew by 3 MB. 256 MiB: 2,896 ms
  and 1 MB writing, 300 ms and 39 MB reading.
- The server killed in the middle, 5 times each way: nothing there, never half a file.
- The rows named `pg` in the output are PostgreSQL's first process alone, not the one that did the work. Do not use them.

### The frame

The product's sandbox attribute and policy, a page of its own inside, by Playwright on Linux: Chrome 158, Edge 158, Chromium 161, Firefox 162 and Playwright's WebKit 27.2. Then in the real Safari 27.2 on macOS 15, by Apple's driver. Everything below came out
the same in the five on Linux unless a line says otherwise. In Safari only these were tried: what the frame refuses (network, Clipboard API,
microphone), the pictures, Open, an upload, sounds and recordings.

- **Refused inside:** the network, the Clipboard API, the microphone, a window of its own, and a download it starts by itself.
- **A picture.** The host's own `blob:` address, sent as text, does not load, and neither does the picture's address on the server. A
  Blob, its bytes, or a `data:` address all show.

| Thumbnail, from a photo of 4000 by 3000 | Bytes | As `data:` | From the host's message to the picture decoded, as a Blob |
| --- | --- | --- | --- |
| 96, WebP | 1,270 | 1,719 | 1 to 2 ms |
| 480, WebP | 11,682 | 15,599 | 1 to 3 ms |
| 960, WebP | 33,242 | 44,347 | 5 to 8 ms |
| 960, PNG | 1,186,440 | 1,581,942 | 10 to 20 ms |

  These are the medians on Linux. In its last run Safari took 3, 12, 14 and 37 ms. Thirty at 96 at once: 6 to 30 ms. Only the WebP widths fit in a page message of 64 KB as a `data:` address.
- **Handed over 500 times each way** (a Blob, and its bytes) in the five Linux browsers: every picture showed, the slowest in 11 ms. In Chromium
  161 the very first picture after the start loaded, but `img.decode()` never answered, in 2 runs of 3 (`frame-chromium` ends with a failed
  check for it). So the Image part should wait for `load`, not for `decode()`.
- **Open and Download.** The click in the frame counts as the person's for the host too, so the host may open its viewer, a download
  and the picker. A download of 50 MiB took 0.1 to 0.5 s and one of 256 MiB 0.8 to 2.6 s, every byte right (25 and 25 downloads).
- **The picker.** It opens after a click in the frame and after one on the host's own button.

| | 50 MiB, 5 times | 256 MiB, 5 times | Server grew by, at most | The whole browser grew by, at most |
| --- | --- | --- | --- | --- |
| Chrome | 74 ms (72 to 82) | 759 ms (370 to 906) | 42 MB | 1 MB |
| Edge | 88 ms (81 to 90) | 509 ms (334 to 906) | 45 MB | 0 MB |
| Chromium | 77 ms (75 to 86) | 904 ms (309 to 919) | 42 MB | 0 MB |
| Firefox | 204 ms (76 to 304) | 1,385 ms (282 to 1,869) | 31 MB | 1 MB |
| WebKit, Linux | 420 ms (319 to 535) | 2,845 ms (1,492 to 2,871) | 15 MB | 13 MB |

  Safari's driver could not hand it a file from the disk that it could read (`NotReadableError`), so its picker is not measured. A file made
  in the page and uploaded by the same code was stored whole: 50 MiB in 242 ms (176 to 569), 256 MiB in 1,721 ms (1,167 to 2,412).

  A tab closed in the middle of 256 MiB: the old file kept and nothing left, 5 of 5 in each.
- **A paste.** A PNG put on the machine's clipboard, then Ctrl+V with the frame in focus: the page gets the file, hands it to the host in
  at most 5 ms, and it is stored with every byte. Two sizes, 758 and 977,546 bytes. A dropped file of 3 MB came the same way, from an event a
  script made.

### Sounds and recordings

| Browser | Records when nothing is asked | Also | Opus in Ogg |
| --- | --- | --- | --- |
| Chrome 158, Edge 158, Chromium 161 | WebM, Opus | MP4 with Opus, not Ogg | plays to the end |
| Firefox 162 | **Ogg, Opus**, and says no type | WebM with Opus, not MP4 | plays to the end |
| **Safari 27.2**, macOS | **MP4, AAC** | MP4 with Opus, WebM with Opus, not Ogg | plays to the end |
| Playwright's WebKit 27.2, Linux | it has no recorder | | plays to the end |

- Every browser also played AAC in MP4, MP3, Opus in MP4 and Opus in WebM to the end.
- **Firefox named no type** for a recording made without asking for one. The recorder should ask by name.
- **Firefox and Safari do not know the length** of a WebM they recorded until it has played (`Infinity`). The Sound part shows a length, so it
  should take the length measured while recording.
- 2 seconds of a tone took 9 KB as Safari's AAC and 32 to 52 KB as Opus.

### A Visit's files

Chrome 158 over its DevTools socket, on one machine with the site. 5 runs.

| A download of 400 MiB, the limit 256 MiB | Refused after the click | What had reached the computer |
| --- | --- | --- |
| The site tells the length, stopped by Chrome's download events | 18 ms (8 to 134) | The site had sent 2 to 10 MiB. No file |
| The site tells the length, stopped at the answer's headers (`Fetch.failRequest`) | 8 ms (6 to 24) | The site had sent 2 to 6 MiB. No download began |
| No length, a site as fast as it can | 2,524 ms (488 to 2,824) | **All 400 MiB, and the file stayed on the disk after the cancel** |
| No length, 100 MiB a second | 3,187 ms (2,904 to 3,242) | **268 to 302 MiB, and the part stayed on the disk** |
| 300 MiB made by the page's own script | 1,290 ms (1,257 to 1,419), most of it the page making the file | It was in the browser already. No file |

- Nothing of any of them went to the server. But "before any of it moves" is true for the way to the server only: the computer takes a
  few MiB at best, and all of it at worst.
- Chrome says how far a download is only now and then, so with no length the limit is passed before anyone hears. And a download
  that is canceled late leaves its file. The runner must remove it.

| Sent on into the app's files, 5 runs | The download itself | Sent on to a folder | Sent on to a bucket |
| --- | --- | --- | --- |
| 100 MiB | 669 ms (571 to 1,125) | 525 ms (156 to 750) | 1,176 ms (913 to 1,561) |
| 256 MiB | 1,696 ms (1,524 to 1,738) | 1,602 ms (1,562 to 1,609) | 2,625 ms (2,418 to 3,012) |

- The sender was a process of its own and held at most 12 MB (22 MB resident). The server grew by at most 53 MB.
- The sender killed in the middle of 256 MiB: the old file kept and nothing left, 5 of 5 on each store.

| Written as a file, 7 runs | Time | Size | To the store |
| --- | --- | --- | --- |
| Screenshot, the window (1280 by 713) | 50 ms (49 to 84) | 182 KB | 2 ms |
| Screenshot, a page 12,808 high | 782 ms (777 to 845) | 3.3 MB | 8 ms |
| PDF, 14 pages | 60 ms (51 to 273) | 119 KB | 3 ms |
| PDF, 267 pages | 1,523 ms (1,466 to 1,575) | 2.3 MB | 8 ms |

- Chrome hands a screenshot over as text a third larger than the file, whole. A PDF can come as a stream: the time was the same.

## The ADR sentences this changes

**ADR 0415**

1. §3, "The body of a `write` is bytes, text, a stream, an outside response, …": add "A body whose source breaks writes
   nothing, and the old file stays. The platform's `write` tells the server that the source ended well, and the server stores the
   file only then. A length is not enough: often there is none."
2. §3, "`read(path)` | A stream, with `bytes()` and `text()`": add "which refuse a file over 50 MiB with `message_too_large`,
   because its bytes are outside the limit on V8's heap".
3. §3, "**`pack`** makes the zip in the store, without the bytes passing through code.": add "The files are stored as they are,
   not compressed, and a pack holds at most 65,535 of them."
4. §5, "**Image.** The host hands a thumbnail into the frame.": to "The host hands the thumbnail's bytes into the frame as a Blob,
   and the frame makes its own `blob:` address. An address made by the host does not load there."
5. §5, "What a person pastes or drops passes through it once, on its way to the host.": add "It is not held to a page message's
   64 KB, but to the File picker's limits."
6. §10, "A deleted file is kept 7 days, a starting value.": add "The delete is a mark on the file's record. The bytes stay where
   they are until the 7 days are over."
7. §11, "can download an app's files as a zip, whole or one folder": add "in the large-archive form (zip64) where it passes 4 GB or
   65,535 files".
8. §13, "One outbound request still carries at most 100 MiB (ADR 0408), so a larger file goes out only to a service that takes it in
   parts.": to "One outbound request carries at most 101 MiB, so a file of 100 MiB fits with the form around it. A larger one …".
9. "Not decided here", "**How code names one of its files in a request to an outside service.**": decide it. "Code names the file in
   the form and the server puts it in. A stream through code works too. `FormData` with the file as a `Blob` does not: 99 MiB took
   the process to 471 MB, past its 384 MB."
10. Consequences, "The build needs three things that do not exist": add a fourth and a fifth, "a body passed on as a stream by the
    outbound guard" and "a sweep of the parts and unfinished uploads a killed server leaves".
11. Consequences, "What was measured: little of this. …": replace the list with these numbers. What stays unmeasured is below.

**ADR 0402**

12. §8, "the App sandbox closes that call's connection. It alone stops and the app's other calls go on.": to "the App sandbox
    closes that call's connection, and the server ends every request the call still has open (§6). Closing the connection alone does
    not stop a body on its way." The "Measured: a call given up by its caller sent nothing more" holds for small requests only.

**ADR 0408 and ADR 0413**

13. "An outbound request's body | 100 MiB": to "101 MiB, passed on as it comes". ADR 0413 also gains the 50 MiB of `bytes()` and the
    65,535 files of a pack.

**ADR 0410**

14. "A message from a page | 64 KB": add "a pasted or dropped file apart, which is held to the File picker's limits".

**ADR 0411**

15. §11, "A file over the limit is refused from its size, before any of it moves.": to "A file over the limit never goes to the server. When
    the site tells its size it is stopped before the browser takes the file. When it does not, the download is canceled once Chrome
    reports it over the limit, which can be after all of it has reached the computer, and the runner removes what is left."


## How to run it

On GitHub: a push to the research branch that touches this folder runs `.github/workflows/research-app-files.yml`. A line
`[only pack pg]` in the commit's message runs the groups whose names start so. Each group uploads its output.

On a Linux machine with Docker and Bun, from this folder:

```sh
. ./images.sh; export PYTHON; ./up.sh       # containers named appfiles-*, on a network with no way out
sudo -E env PATH="$PATH" REPS=5 bun 1-streams.ts   # memory of other users' processes needs root; without it, NaN
./down.sh                                   # removes all of it
```

`groups.json` has every group's containers and command. `frame/ci.sh frame-firefox` runs the frame in one browser; it installs
packages, so use it on a throwaway machine.

| File | What it does |
| --- | --- |
| `1-streams.ts`, `1b-shapes.ts` | Writing and reading through the App sandbox, and other shapes of the same |
| `2-cut.ts`, `box/end.ts`, `box/gone.ts` | Everything cut in the middle, and what workerd puts on the wire |
| `3-send.ts` | A file sent to a stand-in service as a form |
| `4-pack.ts`, `4-copy.ts`, `4-days.ts` | The zip, copies, the 7 days |
| `5-pg.ts`, `6-limits.ts` | PostgreSQL as the store, the 256 MiB limit |
| `frame/` | The sealed frame: `run.mjs` by Playwright, `safari.mjs` by Apple's driver |
| `visit/` | A Visit's downloads, screenshots and PDFs |
| `box/` | What runs in the containers: the server, the stores, the zip writer, the supervisor, the app |
| `out/` | Each group's output, with the lines of Docker's image downloads taken out |

`c/launcher.c` and `box/cage.ts` were copied from the App sandbox's harness on the research branch
`research/app-sandbox-confinement`. The frame's attribute and policy were copied from `packages/client/src/lib/isolated-page.ts`.

## What was not measured

- **Which recordings a WhatsApp number takes.** Nothing was sent to WhatsApp or to any outside service.
- **The phone:** its WebView, its picker and recorder, and playing Opus in Ogg on Android and on an iPhone.
- **In Safari:** a download, the picker with a file from the disk, a paste, a tab closed halfway. Playwright's WebKit on macOS never got a
  machine to run on.
- **Power loss.** Processes were killed, machines were not. `fsync` made no difference to the time (1.67 s for 256 MiB) and was not
  tested for what it saves.
- **A real bucket** (S3, R2): only MinIO on the same machine. Its copy inside the store may be quicker, and a part refused or slowed
  by the service was not tried.
- **A real network** between the App sandbox, the server, the bucket, a person's browser or a connected computer.
- **The product's supervisor, Bridge and runner**, which are not built. The Visit used Chrome's own commands.
- **A drag from the desktop.** No driver does it. The drop was an event made by a script, with a real `File` in it.
- **A microphone.** The recorder was fed a tone made in the page.
- **`words`, a post's copies, an Assignment's files, `list` through the sandbox, and the 20 GiB a day.**
- **Memory of a thumbnail's making.** The server reads the picture whole for it, as it does today.
- **A pack made by the bucket itself** from parts it already has, without the server carrying them.
