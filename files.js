// File sharing: file cards, sending, receiving and cancelling.

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/webm"];
const AUDIO_TYPES = ["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg"];

const cancelled = new Map();   // files I cancelled while sending

// Icon and colour for each kind of file, chosen by the file name ending.
const FILE_KINDS = [
  ["pdf", "file-pdf", "#dc2626"],
  ["doc docx odt rtf", "file-word", "#2563eb"],
  ["xls xlsx ods csv", "file-excel", "#15803d"],
  ["ppt pptx odp", "file-powerpoint", "#ea580c"],
  ["zip rar 7z gz tar", "file-zipper", "#a16207"],
  ["mp3 wav m4a ogg aac flac", "file-audio", "#db2777"],
  ["mp4 mkv mov webm avi", "file-video", "#7c3aed"],
  ["png jpg jpeg gif webp svg bmp heic", "file-image", "#0891b2"],
  ["html css js json py java c cpp xml", "file-code", "#475569"],
  ["txt md", "file-lines", "#64748b"],
];

function fileKind(name) {
  const ending = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const found = FILE_KINDS.find(([list]) => list.split(" ").includes(ending));
  return {
    label: ending && ending.length <= 5 ? ending.toUpperCase() : "FILE",
    icon: found ? found[1] : "file",
    colour: found ? found[2] : "#6366f1",
  };
}

function element(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text) item.textContent = text;
  return item;
}

function roundButton(icon, label, className) {
  const button = element("button", className);
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(makeIcon(icon));
  return button;
}

/* ---------- The card shown in the chat ---------- */

function addFileCard({ id, name, size, mime, mine, voice, duration, replyTo, file }) {
  const parts = makeBubble("", mine);
  const { bubble, body, meta, time } = parts;
  bubble.classList.add("file-message");

  const card = element("div", "file-card");
  const kind = fileKind(name);
  const tile = element("div", "file-tile");
  tile.style.background = kind.colour;
  tile.append(makeIcon(kind.icon));

  const info = element("div", "file-info");
  const title = element("span", "file-name", name);
  title.title = name;
  info.append(title, element("span", "file-size", `${formatSize(size)} · ${kind.label}`));

  const cancel = roundButton("xmark", `Cancel ${name}`, "file-action file-cancel");
  cancel.addEventListener("click", () => cancelFile(id));
  card.append(tile, info, cancel);

  if (voice) {
    card.classList.add("voice-card");
    tile.replaceChildren(makeIcon("microphone"));
    tile.style.background = "#db2777";
    title.textContent = "Voice message";
    info.lastChild.textContent = formatTime(duration);
  }

  const bar = element("div", "file-bar");
  const fill = element("span");
  bar.append(fill);
  body.append(card, bar);

  const status = (text, icon) => {
    meta.textContent = `${text} · ${time}`;
    if (icon) meta.prepend(makeIcon(icon), " ");
  };
  const done = () => {
    bar.remove();
    cancel.remove();
  };

  // Replace the plain card with a preview or player once the file is here.
  const show = (url) => {
    if (voice) {
      card.replaceWith(makePlayer(url, duration, name));
    } else if (IMAGE_TYPES.includes(mime)) {
      const photo = element("button", "photo");
      photo.type = "button";
      photo.setAttribute("aria-label", `View ${name}`);
      const image = element("img");
      image.alt = name;
      image.onload = () => follow && scrollToLatest();
      // A damaged picture falls back to the normal file card.
      image.onerror = () => {
        photo.remove();
        bubble.classList.remove("has-preview");
      };
      image.src = url;
      photo.append(image);
      photo.addEventListener("click", () => openViewer(url, name));
      body.prepend(photo);
      bubble.classList.add("has-preview");
    } else if (VIDEO_TYPES.includes(mime)) {
      const video = element("video", "clip");
      video.controls = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.onerror = () => {
        video.remove();
        bubble.classList.remove("has-preview");
      };
      video.src = url;
      body.prepend(video);
      bubble.classList.add("has-preview");
    }
  };
  let follow = true;

  status(mine ? "Waiting" : "Receiving");
  registerMessage(id, bubble, { mine, preview: voice ? "🎤 Voice message" : `📎 ${name}`, replyTo });
  addToChat(bubble, mine);
  // My own pictures, videos and voice messages can be previewed straight away.
  if (file && (voice || IMAGE_TYPES.includes(mime) || VIDEO_TYPES.includes(mime))) {
    const url = URL.createObjectURL(file);
    fileLinks.push(url);
    show(url);
  }

  return {
    progress(amount) {
      const percent = size ? Math.floor((amount / size) * 100) : 100;
      fill.style.width = percent + "%";
      status(`${mine ? "Sending" : "Receiving"} ${percent}%`);
    },
    finish(text, icon) {
      done();
      status(text, icon);
    },
    fail(text) {
      done();
      bubble.classList.add("failed");
      status(text, "triangle-exclamation");
    },
    // Called on the receiving side when the whole file has arrived.
    complete(url) {
      follow = nearBottom();
      done();
      status("Received");
      const link = element("a", "file-action");
      link.href = url;
      link.download = name;
      link.title = "Download";
      link.setAttribute("aria-label", `Download ${name}`);
      link.append(makeIcon("download"));
      if (!voice) card.append(link);
      show(url);
      if (follow) scrollToLatest();
    },
  };
}

/* ---------- Full-screen picture viewer ---------- */

function openViewer(url, name) {
  $("viewerImage").src = url;
  $("viewerImage").alt = name;
  $("viewerName").textContent = name;
  $("viewerDownload").href = url;
  $("viewerDownload").download = name;
  $("viewer").showModal();
}

function closeViewer() {
  if ($("viewer").open) $("viewer").close();
  $("viewerImage").removeAttribute("src");
}

$("viewerClose").addEventListener("click", closeViewer);

/* ---------- Sending ---------- */

function queueFile(file, extra = {}) {
  const item = { file, id: newId(), replyTo: takeReply(), ...extra };
  item.mime = file.type.split(";")[0];
  item.ui = addFileCard({
    id: item.id, name: file.name, size: file.size, mime: item.mime, mine: true,
    voice: item.voice, duration: item.duration, replyTo: item.replyTo, file,
  });
  sendQueue.push(item);
  sendNext();
}

function queueFiles(files) {
  if (!chatting) return;
  [...files].forEach((file) => {
    if (file.size > MAX_FILE) return toast(`${file.name} is too big. The limit is 50 MB.`);
    queueFile(file);
  });
}

// Files are sent one at a time, in pieces, waiting for the receiver to keep up.
async function sendNext() {
  if (sending || !chatting || !sendQueue.length) return;
  const conn = current;
  const item = sendQueue.shift();
  const { file } = item;
  let stopped = false;
  let wake = null;
  item.acked = 0;
  item.wake = () => wake && wake();
  item.stop = () => {
    stopped = true;
    item.wake();
  };
  sending = item;

  try {
    // Read the first piece before announcing, so unreadable files (folders) fail cleanly.
    let piece = await file.slice(0, CHUNK).arrayBuffer();
    if (stopped) return;
    await conn.send({
      type: "file-start", id: item.id, name: file.name, size: file.size, mime: item.mime,
      voice: Boolean(item.voice), duration: item.duration || 0, replyTo: item.replyTo,
    });
    let offset = 0;
    while (offset < file.size) {
      while (!stopped && offset - item.acked >= WINDOW) await new Promise((resolve) => (wake = resolve));
      if (offset) piece = await file.slice(offset, offset + CHUNK).arrayBuffer();
      if (stopped) return;
      await conn.send({ type: "chunk", id: item.id, data: piece });
      offset += piece.byteLength;
    }
  } catch {
    if (stopped) return;
    item.ui.fail("Could not send");
    sending = null;
    conn.send({ type: "file-cancel", id: item.id });
    sendNext();
  }
}

// The receiver reports how much has arrived.
function sendProgress(data) {
  if (!sending || data.id !== sending.id) {
    // It had already arrived by the time I pressed cancel.
    if (data.done && cancelled.has(data.id)) cancelled.get(data.id).finish("Delivered", "check-double");
    return;
  }
  sending.acked = Number(data.received) || 0;
  if (data.done) {
    sending.ui.finish("Delivered", "check-double");
    sending = null;
    sendNext();
  } else {
    sending.ui.progress(sending.acked);
    sending.wake();
  }
}

/* ---------- Cancelling ---------- */

// Stop a file, whether I am sending or receiving it.
function cancelFile(id) {
  const waiting = sendQueue.find((item) => item.id === id);
  if (waiting) {
    sendQueue = sendQueue.filter((item) => item !== waiting);
    return waiting.ui.fail("Cancelled");
  }
  if (!chatting) return;
  if (sending && sending.id === id) {
    current.send({ type: "file-cancel", id });
    cancelled.set(id, sending.ui);
    stopSending("Cancelled");
  } else if (receiving && receiving.id === id) {
    current.send({ type: "file-cancel", id });
    receiving.ui.fail("Cancelled");
    receiving = null;
  }
}

function stopSending(text) {
  sending.stop();
  sending.ui.fail(text);
  sending = null;
  sendNext();
}

// My friend cancelled.
function remoteCancel({ id }) {
  const text = `Cancelled by ${nameOf(current)}`;
  if (sending && sending.id === id) stopSending(text);
  else if (receiving && receiving.id === id) {
    receiving.ui.fail(text);
    receiving = null;
  }
}

/* ---------- Receiving ---------- */

function receiveStart({ id, name, size, mime, voice, duration, replyTo }) {
  if (!isId(id) || messages.has(id)) return;
  if (!Number.isInteger(size) || size < 0 || size > MAX_FILE) return;
  if (receiving) receiving.ui.fail("Incomplete");
  const safeName = String(name).slice(0, 200) || "file";
  const known = [...IMAGE_TYPES, ...VIDEO_TYPES, ...AUDIO_TYPES];
  const type = known.includes(mime) ? mime : "application/octet-stream";
  const isVoice = voice === true && AUDIO_TYPES.includes(type);
  const seconds = Math.min(Math.max(Number(duration) || 0, 0), 600);

  receiving = {
    id, size, mime: type, parts: [], received: 0,
    ui: addFileCard({
      id, name: safeName, size, mime: type, mine: false, voice: isVoice,
      duration: seconds, replyTo: isId(replyTo) ? replyTo : null,
    }),
  };
  notify(nameOf(current), isVoice ? "Sent a voice message" : `Sending a file: ${safeName}`, "message");
  if (size === 0) receiveDone();
}

function receiveChunk({ id, data }) {
  const file = receiving;
  if (!file || id !== file.id || !data || !data.byteLength) return;
  if (file.received + data.byteLength > file.size) return;
  file.parts.push(data);
  file.received += data.byteLength;
  if (file.received === file.size) return receiveDone();
  file.ui.progress(file.received);
  current.send({ type: "progress", id, received: file.received });
}

function receiveDone() {
  const file = receiving;
  receiving = null;
  const url = URL.createObjectURL(new Blob(file.parts, { type: file.mime }));
  fileLinks.push(url);
  file.ui.complete(url);
  current.send({ type: "progress", id: file.id, received: file.size, done: true });
}

/* ---------- Choosing and dropping files ---------- */

$("attachButton").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", () => {
  queueFiles($("fileInput").files);
  $("fileInput").value = "";
});

// Drag and drop. Also stops the browser from opening a dropped file and losing the chat.
const hasFiles = (event) => event.dataTransfer && event.dataTransfer.types.includes("Files");

window.addEventListener("dragover", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  $("dropHint").hidden = !chatting;
});
window.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) $("dropHint").hidden = true;
});
window.addEventListener("drop", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  $("dropHint").hidden = true;
  if (!document.querySelector("dialog[open]")) queueFiles(event.dataTransfer.files);
});
