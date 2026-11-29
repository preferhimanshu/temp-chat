// Nothing is saved: everything disappears when the tab is closed or refreshed.

const PREFIX = "tempchat-v3-";        // avoids clashes with other apps on the shared server
const MAX_FILE = 50 * 1024 * 1024;    // 50 MB per file
const CHUNK = 64 * 1024;              // files are sent in small pieces
const WINDOW = 1024 * 1024;           // how far the sender may run ahead of the receiver
const EMOJIS = ["😀", "😂", "😊", "😍", "😎", "😢", "👍", "🙏", "🎉", "❤️", "🔥", "✅"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

const AVATARS = ["tiger.jpg", "fox.svg", "panda.svg", "cat.svg", "rabbit.svg", "bear.svg"];

const $ = (id) => document.getElementById(id);

let peer = null;          // my online account
let myName = "";
let current = null;       // connection I am requesting or chatting on
let incoming = null;      // request waiting for my answer
let chatting = false;     // true while a chat is live

let requestTimer, incomingTimer, toastTimer, typingTimer;
let lastTypingSent = 0;
let fileLinks = [];
let sendQueue = [];
let sending = null;       // file being sent now
let receiving = null;     // file being received now
let audio = null;

/* ---------- Helpers ---------- */

function toast(text) {
  clearTimeout(toastTimer);
  $("toast").textContent = text;
  $("toast").hidden = !text;
  if (text) toastTimer = setTimeout(() => ($("toast").hidden = true), 5000);
}

function showScreen(id) {
  ["loginScreen", "homeScreen", "chatScreen"].forEach((screen) => {
    $(screen).hidden = screen !== id;
  });
  document.body.classList.toggle("in-chat", id === "chatScreen");
}

const isValid = (name) => /^[a-z0-9]{3,20}$/.test(name);
const readName = (input) => input.value.trim().toLowerCase();
const nameOf = (conn) => conn.peer.replace(PREFIX, "");

// The picture is worked out from the username, so both people see the same one.
function setAvatar(element, name) {
  const total = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 0);
  element.style.backgroundImage = `url("avatars/${AVATARS[total % AVATARS.length]}")`;
}

function makeIcon(name) {
  const icon = document.createElement("i");
  icon.className = `fa-solid fa-${name}`;
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

// Put an icon and some text inside an element (text is never treated as HTML).
function setLabel(element, icon, text) {
  const label = document.createElement("span");
  label.textContent = text;
  element.replaceChildren(makeIcon(icon), " ", label);
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

// A softer tone the caller hears while waiting.
function ringback() {
  if (!audio) return;
  audio.resume();
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = 440;
  volume.gain.value = 0.05;
  tone.connect(volume).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + 1);
}

function beep() {
  if (!audio) return;
  audio.resume();
  [0, 0.18].forEach((delay, i) => {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const start = audio.currentTime + delay;
    tone.frequency.value = i ? 880 : 660;
    volume.gain.setValueAtTime(0.15, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.15);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.15);
  });
}

/* ---------- Live hints while typing a username ---------- */

function checkInput(input, hint, button, emptyText) {
  const name = readName(input);
  let message = emptyText;
  let state = "";

  if (name) {
    state = "bad";
    if (/[^a-z0-9]/.test(name)) message = "Only letters and numbers, no spaces or symbols";
    else if (name.length < 3) message = "Type at least 3 characters";
    else if (button === $("connectButton") && name === myName) message = "That is your own username";
    else {
      state = "good";
      message = "Looks good";
    }
  }
  hint.textContent = message;
  hint.className = "hint " + state;
  button.disabled = state !== "good" || (button === $("connectButton") && current !== null && !chatting);
}

const checkLogin = () =>
  checkInput($("usernameInput"), $("usernameHint"), $("loginButton"), "3 to 20 letters or numbers");
const checkFriend = () =>
  checkInput($("friendInput"), $("friendHint"), $("connectButton"), "Type your friend's exact username");

$("usernameInput").addEventListener("input", checkLogin);
$("friendInput").addEventListener("input", checkFriend);

// Opened from an invite link? Fill in the friend's name.
const invited = (new URLSearchParams(location.search).get("user") || "").toLowerCase();
if (isValid(invited)) {
  $("friendInput").value = invited;
  $("inviteNote").textContent = `Choose your own username to chat with ${invited}.`;
  $("inviteNote").hidden = false;
}

/* ---------- 1. Go online / offline ---------- */

$("loginForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = readName($("usernameInput"));
  if (!isValid(name)) return;
  if (typeof Peer === "undefined") return toast("Could not load PeerJS. Check your internet and refresh.");

  // Browsers only allow sound after a click, so prepare it here.
  if (window.AudioContext) audio = audio || new AudioContext();

  $("loginButton").disabled = true;
  setLabel($("loginButton"), "spinner fa-spin", "Connecting...");
  const me = new Peer(PREFIX + name);
  peer = me;

  me.on("open", () => {
    if (me !== peer) return;
    myName = name;
    $("myName").textContent = name;
    setAvatar($("myAvatar"), name);
    if (!chatting && $("chatScreen").hidden) showScreen("homeScreen");
    checkFriend();
  });

  me.on("connection", (conn) => me === peer && handleRequest(conn));
  me.on("call", (media) => me === peer && handleCall(media));

  // Lost the server: an open chat keeps working, but search needs the server.
  me.on("disconnected", () => {
    setTimeout(() => {
      if (me === peer && !me.destroyed && me.disconnected) me.reconnect();
    }, 3000);
  });

  me.on("error", (error) => {
    if (me !== peer) return;
    if (error.type === "peer-unavailable") {
      if (current && !chatting) stopRequest("User not found. Check the username and ask your friend to stay online.");
    } else if (error.type === "unavailable-id") {
      goOffline("That username is in use. Choose another or try again shortly.");
    } else if (!$("loginScreen").hidden) {
      goOffline("Could not connect. Check your internet and try again.");
    } else {
      toast("Connection problem: " + error.type);
    }
  });
});

function goOffline(message) {
  const old = peer;
  peer = null;
  if (current) stopRequest();
  clearIncoming();
  clearChat();
  if (old) old.destroy();
  myName = "";
  setLabel($("loginButton"), "arrow-right-to-bracket", "Go online");
  showScreen("loginScreen");
  checkLogin();
  toast(message);
}

$("offlineButton").addEventListener("click", () => goOffline("You are offline."));

$("inviteButton").addEventListener("click", async () => {
  const link = location.href.split(/[?#]/)[0] + "?user=" + myName;
  const local = location.protocol === "file:";
  try {
    await navigator.clipboard.writeText(link);
    toast(local ? "Link copied. It works for friends only after you put the app online." : "Invite link copied.");
  } catch {
    prompt("Copy this invite link:", link);
  }
});

/* ---------- 2. Requests ---------- */

$("searchForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = readName($("friendInput"));
  if (!isValid(name) || name === myName || current || incoming) return;
  if (peer.disconnected) return toast("Reconnecting to the server. Try again in a moment.");

  current = peer.connect(PREFIX + name, { reliable: true });
  listen(current);
  $("connectButton").disabled = true;
  $("waitingText").textContent = `Waiting for ${name} to accept...`;
  $("waitingBox").hidden = false;
  requestTimer = setTimeout(
    () => cancelRequest("No answer. Your friend may be busy, or the network blocked the connection."),
    45000
  );
});

// Forget my outgoing request.
function stopRequest(message) {
  clearTimeout(requestTimer);
  const old = current;
  current = null;
  if (old) old.close();
  $("waitingBox").hidden = true;
  checkFriend();
  if (message) toast(message);
}

// Same, but also tell the other person so their popup closes.
function cancelRequest(message) {
  const conn = current;
  if (!conn || chatting) return;
  current = null;
  if (conn.open) sendAndClose(conn, "cancel");
  else {
    conn.on("open", () => sendAndClose(conn, "cancel"));
    setTimeout(() => conn.close(), 10000);
  }
  stopRequest(message);
}

$("cancelButton").addEventListener("click", () => cancelRequest("Request cancelled."));

function sendAndClose(conn, type) {
  conn.send({ type });
  setTimeout(() => conn.close(), 1000);   // give the message time to arrive
}

function handleRequest(conn) {
  // A repeat request from the same person replaces the old one.
  if (incoming && incoming.peer === conn.peer) clearIncoming();

  // Only one live chat or request at a time.
  if (current || incoming) {
    conn.on("open", () => sendAndClose(conn, "busy"));
    return;
  }
  incoming = conn;
  listen(conn);
  incomingTimer = setTimeout(clearIncoming, 50000);
  conn.on("open", () => {
    if (incoming !== conn) return;
    const name = nameOf(conn);
    $("requestName").textContent = name;
    setAvatar($("requestAvatar"), name);
    $("requestWarning").hidden = $("chatScreen").hidden;
    $("requestDialog").showModal();
    beep();
  });
}

function clearIncoming() {
  clearTimeout(incomingTimer);
  const old = incoming;
  incoming = null;
  if (old) old.close();
  if ($("requestDialog").open) $("requestDialog").close();
}

function rejectRequest() {
  if (!incoming) return;
  const conn = incoming;
  incoming = null;
  clearIncoming();
  sendAndClose(conn, "reject");
}

$("acceptButton").addEventListener("click", () => {
  if (!incoming || !incoming.open) return clearIncoming();
  const conn = incoming;
  incoming = null;
  clearIncoming();
  current = conn;
  conn.send({ type: "accept" });
  startChat();
});

$("rejectButton").addEventListener("click", rejectRequest);
$("requestDialog").addEventListener("cancel", (event) => {   // Escape key
  event.preventDefault();
  rejectRequest();
});

/* ---------- 3. Connection messages ---------- */

function listen(conn) {
  conn.on("data", (data) => {
    if (!data) return;
    if (conn === incoming && data.type === "cancel") {
      clearIncoming();
      return toast("The chat request was cancelled.");
    }
    // Ignore anything from someone who is not my current connection.
    if (conn !== current) return;

    if (!chatting) {
      if (data.type === "accept") startChat();
      if (data.type === "reject") stopRequest("Your request was rejected.");
      if (data.type === "busy") stopRequest("That user is busy. Try again later.");
      return;
    }

    if (data.type === "text" && typeof data.text === "string") {
      showTyping(false);
      addText(data.text.slice(0, 2000), false);
    } else if (data.type === "typing") showTyping(true);
    else if (data.type === "bye") endChat(`${nameOf(conn)} ended the chat.`);
    else if (data.type === "file-start") receiveStart(data);
    else if (data.type === "chunk") receiveChunk(data);
    else if (data.type === "progress") sendProgress(data);
    else if (data.type === "call-end") remoteCallEnd(data);
    else if (data.type === "call-state") remoteCallState(data);
  });

  const closed = () => {
    if (conn === incoming) clearIncoming();
    if (conn !== current) return;
    if (chatting) endChat(`${nameOf(conn)} disconnected.`);
    else stopRequest("The request could not be completed.");
  };
  conn.on("close", closed);
  conn.on("error", closed);
  conn.on("iceStateChanged", (state) => {
    if (state === "failed" || state === "closed") closed();
  });
}

/* ---------- 4. Chat ---------- */

function startChat() {
  clearTimeout(requestTimer);
  clearChat();
  chatting = true;
  const name = nameOf(current);
  $("waitingBox").hidden = true;
  $("friendName").textContent = name;
  setAvatar($("friendAvatar"), name);
  $("chatState").textContent = "Connected";
  setLive(true);
  showScreen("chatScreen");
  addSystem(`You are chatting with ${name}. Messages are not saved.`);
  toast("");
}

// The chat stays on screen until the user closes it.
function endChat(reason) {
  if (!chatting) return;
  endCall();
  showTyping(false);
  if ($("endDialog").open) $("endDialog").close();
  chatting = false;
  const old = current;
  current = null;
  if (old) setTimeout(() => old.close(), 500);

  clearTimeout(typingTimer);
  if (sending) sending.stop();
  sendQueue.concat(sending || []).forEach((item) => item.ui.fail("Not delivered"));
  sendQueue = [];
  sending = null;
  if (receiving) receiving.ui.fail("Incomplete");
  receiving = null;

  $("chatState").textContent = "Chat ended";
  setLive(false);
  $("dropHint").hidden = true;
  addSystem(reason + " Save any files you need before leaving.");
  checkFriend();
}

function clearChat() {
  endCall();
  chatting = false;
  clearTimeout(typingTimer);
  if (sending) sending.stop();
  sending = null;
  sendQueue = [];
  receiving = null;
  fileLinks.forEach((url) => URL.revokeObjectURL(url));
  fileLinks = [];
  $("messages").textContent = "";
  $("messageInput").value = "";
  $("sendButton").disabled = true;
  toggleEmojis(false);
  clearUnread();
}

// Switch the screen between a live chat and an ended one.
function setLive(live) {
  $("chatScreen").classList.toggle("live", live);
  $("composer").hidden = !live;
  $("endedBar").hidden = live;
  $("voiceButton").hidden = $("videoButton").hidden = $("leaveButton").hidden = !live;
}

$("leaveButton").addEventListener("click", () => $("endDialog").showModal());
$("stayButton").addEventListener("click", () => $("endDialog").close());
$("endButton").addEventListener("click", () => {
  $("endDialog").close();
  if (!chatting) return;
  current.send({ type: "bye" });
  endChat("You ended the chat.");
});

$("homeButton").addEventListener("click", () => {
  clearChat();
  $("friendInput").value = "";
  checkFriend();
  showScreen("homeScreen");
});

function showTyping(on) {
  clearTimeout(typingTimer);
  $("typing").hidden = !on;
  if (!chatting) return;
  $("chatState").textContent = on ? "typing..." : "Connected";
  if (on) typingTimer = setTimeout(() => showTyping(false), 2500);
}

/* Unread messages: while scrolled up, on the call screen, or in another tab */
let unreadBelow = 0;
let unreadCall = 0;
let unreadTab = 0;

const nearBottom = () => {
  const box = $("messages");
  return box.scrollHeight - box.scrollTop - box.clientHeight < 100;
};

function showCounts() {
  [["jumpCount", unreadBelow], ["callUnread", unreadCall]].forEach(([id, count]) => {
    $(id).textContent = count;
    $(id).hidden = !count;
  });
  document.title = unreadTab ? `(${unreadTab}) Temp Chat` : "Temp Chat";
}

function clearUnread() {
  unreadBelow = unreadCall = unreadTab = 0;
  $("jumpButton").hidden = true;
  showCounts();
}

function scrollToLatest() {
  $("messages").scrollTop = $("messages").scrollHeight;
  unreadBelow = 0;
  $("jumpButton").hidden = true;
  showCounts();
}

$("jumpButton").addEventListener("click", scrollToLatest);
$("messages").addEventListener("scroll", () => {
  $("jumpButton").hidden = nearBottom();
  if ($("jumpButton").hidden && unreadBelow) {
    unreadBelow = 0;
    showCounts();
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    unreadTab = 0;
    showCounts();
  }
});

// Add an item and scroll down, unless the user is reading older messages.
function addToChat(element, mine) {
  const follow = mine || nearBottom();
  $("messages").appendChild(element);
  if (follow) scrollToLatest();
  const fromFriend = element.classList.contains("message") && !mine;
  if (fromFriend) {
    if (!follow) unreadBelow++;
    if (isCallFull()) unreadCall++;
    if (document.hidden) unreadTab++;
    showCounts();
  }
}

function addSystem(text) {
  const line = document.createElement("div");
  line.className = "system";
  line.textContent = text;
  addToChat(line, false);
}

// textContent (not innerHTML) stops a friend from injecting code into the page.
function makeBubble(text, mine) {
  const bubble = document.createElement("div");
  bubble.className = mine ? "message mine" : "message";

  const body = document.createElement("div");
  body.className = "text";
  body.textContent = text;

  const meta = document.createElement("span");
  meta.className = "meta";
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  meta.textContent = time;

  bubble.append(body, meta);
  return { bubble, body, meta, time };
}

function addText(text, mine) {
  const parts = makeBubble("", mine);
  // Web addresses become links. Everything else stays plain text.
  text.split(/(https?:\/\/[^\s<>"]+)/).forEach((piece, index) => {
    if (index % 2 === 0) return parts.body.append(piece);
    const link = document.createElement("a");
    link.href = link.textContent = piece;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    parts.body.append(link);
  });
  addToChat(parts.bubble, mine);
}

$("messageForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = $("messageInput").value.trim();
  if (!text || !chatting) return;
  current.send({ type: "text", text });
  addText(text, true);
  $("messageInput").value = "";
  $("sendButton").disabled = true;
  toggleEmojis(false);
  lastTypingSent = 0;
  $("messageInput").focus();
});

function toggleEmojis(show) {
  $("emojiBar").hidden = !show;
  $("emojiButton").setAttribute("aria-expanded", show);
}
$("emojiButton").addEventListener("click", () => toggleEmojis($("emojiBar").hidden));

$("messageInput").addEventListener("input", () => {
  $("sendButton").disabled = !$("messageInput").value.trim();
  if (chatting && $("messageInput").value && Date.now() - lastTypingSent > 1200) {
    lastTypingSent = Date.now();
    current.send({ type: "typing" });
  }
});

EMOJIS.forEach((emoji) => {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = emoji;
  button.addEventListener("click", () => {
    const input = $("messageInput");
    if (input.value.length + emoji.length > input.maxLength) return;
    input.setRangeText(emoji, input.selectionStart, input.selectionEnd, "end");
    input.focus();
    input.dispatchEvent(new Event("input"));
  });
  $("emojiBar").appendChild(button);
});

/* ---------- 5. Files ---------- */

function addFileBubble(name, size, mine) {
  const parts = makeBubble(`${name} (${formatSize(size)})`, mine);
  parts.body.prepend(makeIcon("file"), " ");
  const bar = document.createElement("progress");
  bar.max = 100;
  bar.value = 0;
  parts.bubble.insertBefore(bar, parts.meta);
  const status = (text, icon) => {
    parts.meta.textContent = `${text} · ${parts.time}`;
    if (icon) parts.meta.prepend(makeIcon(icon), " ");
  };
  status(mine ? "Waiting" : "Receiving");
  addToChat(parts.bubble, mine);

  return {
    ...parts,
    status,
    progress(done) {
      const percent = size ? Math.floor((done / size) * 100) : 100;
      bar.value = percent;
      status(`${mine ? "Sending" : "Receiving"} ${percent}%`);
    },
    finish(text, icon) {
      bar.remove();
      status(text, icon);
    },
    fail(text) {
      bar.remove();
      status(text, "triangle-exclamation");
    },
  };
}

function queueFiles(files) {
  if (!chatting) return;
  [...files].forEach((file) => {
    if (file.size > MAX_FILE) return toast(`${file.name} is too big. The limit is 50 MB.`);
    sendQueue.push({ file, ui: addFileBubble(file.name, file.size, true) });
  });
  sendNext();
}

// Files are sent one at a time, in pieces, waiting for the receiver to keep up.
async function sendNext() {
  if (sending || !chatting || !sendQueue.length) return;
  const conn = current;
  const item = sendQueue.shift();
  const { file } = item;
  let stopped = false;
  let wake = null;
  item.id = Math.random().toString(36).slice(2);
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
    await conn.send({ type: "file-start", id: item.id, name: file.name, size: file.size, mime: file.type });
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
    // The receiver cannot finish this file, so the next file-start replaces it.
    sendNext();
  }
}

// The receiver reports how much has arrived.
function sendProgress(data) {
  if (!sending || data.id !== sending.id) return;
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

function receiveStart({ id, name, size, mime }) {
  if (!Number.isInteger(size) || size < 0 || size > MAX_FILE) return;
  if (receiving) receiving.ui.fail("Incomplete");
  const safeName = String(name).slice(0, 200) || "file";
  receiving = {
    id, name: safeName, size,
    mime: IMAGE_TYPES.includes(mime) ? mime : "application/octet-stream",
    parts: [],
    received: 0,
    ui: addFileBubble(safeName, size, false),
  };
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

  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  setLabel(link, "download", `Download ${file.name} (${formatSize(file.size)})`);
  file.ui.body.replaceChildren(link);

  if (IMAGE_TYPES.includes(file.mime)) {
    const image = document.createElement("img");
    image.alt = file.name;
    image.onload = () => ($("messages").scrollTop = $("messages").scrollHeight);
    image.onerror = () => image.remove();
    image.src = url;
    file.ui.body.prepend(image);
  }
  file.ui.finish("Received");
  current.send({ type: "progress", id: file.id, received: file.size, done: true });
}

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
  if (!$("requestDialog").open) queueFiles(event.dataTransfer.files);
});

/* ---------- 6. Voice and video calls ---------- */

let call = null;                  // the call that is ringing or running
const endedCalls = new Set();     // calls cancelled before they reached me

function getMedia(video) {
  return navigator.mediaDevices.getUserMedia({ audio: true, video: video ? { facingMode: "user" } : false });
}

function newCall(id, video) {
  call = {
    id, video, media: null, stream: null, cameras: [], remote: {},
    ringer: null, timeout: null, clock: null,
  };
  $("voiceButton").disabled = $("videoButton").disabled = true;
  return call;
}

const isCallFull = () => !$("callPanel").hidden && !$("callPanel").classList.contains("mini");

// Show the full call screen, or shrink it to a bar so the chat can be used.
function setCallView(full) {
  $("callPanel").classList.toggle("mini", !full);
  // Keep keyboard focus off the chat while the call screen covers it.
  document.querySelectorAll("#chatScreen > header, #thread, #composer, #endedBar")
    .forEach((part) => (part.inert = full));
  if (full) {
    $("minimizeButton").focus();
  } else {
    unreadCall = 0;
    scrollToLatest();
  }
}

function showCallPanel(text) {
  const name = nameOf(current);
  $("callPanel").className = call.video ? "no-preview" : "voice";
  $("callKind").textContent = call.video ? "Video call" : "Voice call";
  $("callPeer").textContent = name;
  setAvatar($("callPeerAvatar"), name);
  $("callState").textContent = text;
  document.querySelector("#callPanel .pulse").classList.add("ringing");
  $("remoteStatus").hidden = true;
  setControl($("muteButton"), false, "microphone", "Mute");
  setControl($("cameraButton"), false, "video", "Camera off");
  $("muteButton").disabled = $("cameraButton").disabled = true;
  $("cameraButton").hidden = !call.video;
  $("flipButton").hidden = true;
  $("callPanel").hidden = false;
  toggleEmojis(false);
  setCallView(true);
}

function setControl(button, pressed, icon, text) {
  setLabel(button, icon, text);
  button.setAttribute("aria-pressed", pressed);
  button.setAttribute("aria-label", text);
}

async function useStream(mine, stream) {
  mine.stream = stream;
  $("localVideo").srcObject = stream;
  $("muteButton").disabled = false;
  const hasVideo = stream.getVideoTracks().length > 0;
  $("cameraButton").disabled = !hasVideo;
  $("callPanel").classList.toggle("no-preview", !hasVideo);
  if (!hasVideo) return;
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  if (call !== mine) return;
  mine.cameras = devices.filter((device) => device.kind === "videoinput");
  $("flipButton").hidden = mine.cameras.length < 2;
}

// Tell my friend whether my microphone and camera are on.
function sendCallState() {
  if (!call || !call.stream || !chatting) return;
  current.send({
    type: "call-state",
    id: call.id,
    muted: !call.stream.getAudioTracks().some((track) => track.enabled),
    cameraOff: !call.stream.getVideoTracks().some((track) => track.enabled),
  });
}

function showRemoteState() {
  const { muted, cameraOff } = call.remote;
  const notes = [];
  if (muted) notes.push("muted");
  if (call.video && cameraOff) notes.push("camera off");
  $("remoteStatus").textContent = `${nameOf(current)}: ${notes.join(", ")}`;
  $("remoteStatus").hidden = !notes.length;
  $("callPanel").classList.toggle("show-video", Boolean(call.video && call.clock && !cameraOff));
}

function remoteCallState(data) {
  if (!call || call.id !== data.id) return;
  call.remote = { muted: data.muted === true, cameraOff: data.cameraOff === true };
  showRemoteState();
}

// Use the next camera, for example front and back on a phone.
async function flipCamera() {
  const mine = call;
  if (!mine || !mine.stream || mine.flipping) return;
  const old = mine.stream.getVideoTracks()[0];
  const sender = mine.media.peerConnection.getSenders().find((item) => item.track === old);
  if (!old || !sender) return;
  mine.flipping = true;

  const oldId = old.getSettings().deviceId;
  const index = mine.cameras.findIndex((camera) => camera.deviceId === oldId);
  const next = mine.cameras[(index + 1) % mine.cameras.length];
  const open = (id) => navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: id } } });
  const enabled = old.enabled;
  old.stop();   // many phones allow only one open camera

  try {
    const fresh = await open(next.deviceId).catch(() => {
      toast("Could not switch the camera.");
      return open(oldId);
    });
    const track = fresh.getVideoTracks()[0];
    if (call !== mine) return track.stop();
    track.enabled = enabled;
    mine.stream.removeTrack(old);
    mine.stream.addTrack(track);
    await sender.replaceTrack(track);
    $("localVideo").classList.toggle("rear", track.getSettings().facingMode === "environment");
  } catch {
    if (call === mine) toast("The camera stopped. End the call and try again.");
  } finally {
    mine.flipping = false;
  }
}

// Events shared by outgoing and incoming calls.
function watchCall(mine) {
  mine.media.on("stream", (remote) => {
    if (call !== mine) return;
    // This runs once for sound and again for video, so only attach the stream once.
    if ($("remoteVideo").srcObject !== remote) $("remoteVideo").srcObject = remote;
    $("remoteVideo").play().catch((error) => {
      if (error.name === "NotAllowedError") toast("Tap the screen to hear the call.");
    });
    if (mine.clock) return;
    clearInterval(mine.ringer);
    document.querySelector("#callPanel .pulse").classList.remove("ringing");
    clearTimeout(mine.timeout);
    const started = Date.now();
    const tick = () => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      $("callState").textContent = time;
    };
    tick();
    mine.clock = setInterval(tick, 1000);
    showRemoteState();
    sendCallState();
  });

  const lost = () => call === mine && endCall("Call ended.", "ended");
  mine.media.on("close", lost);
  mine.media.on("error", lost);
  mine.media.on("iceStateChanged", (state) => {
    if (state === "failed" || state === "closed") lost();
  });
}

async function startCall(video) {
  if (!chatting || call) return;
  if (!navigator.mediaDevices) return toast("Calls need the app to be opened over https or localhost.");
  if (peer.disconnected) return toast("Reconnecting to the server. Try again in a moment.");

  const mine = newCall(Math.random().toString(36).slice(2), video);
  showCallPanel("Starting...");

  let stream;
  try {
    stream = await getMedia(video);
  } catch {
    if (call === mine) endCall(`Allow access to your ${video ? "camera and microphone" : "microphone"} to call.`);
    return;
  }
  // The call may have been cancelled while the permission question was open.
  if (call !== mine) return stream.getTracks().forEach((track) => track.stop());

  useStream(mine, stream);
  mine.media = peer.call(current.peer, stream, { metadata: { id: mine.id, video } });
  if (!mine.media) return endCall("Could not start the call.");
  watchCall(mine);
  $("callState").textContent = "Ringing...";
  ringback();
  mine.ringer = setInterval(ringback, 3000);
  mine.timeout = setTimeout(() => endCall("No answer.", "cancelled"), 40000);
}

function handleCall(media) {
  const { id, video } = media.metadata || {};
  // Only the person I am chatting with can call me.
  if (!chatting || media.peer !== current.peer || typeof id !== "string") return media.close();
  if (endedCalls.has(id)) return media.close();
  if (call) {
    current.send({ type: "call-end", id, reason: "busy" });
    return media.close();
  }

  const mine = newCall(id, video === true);
  mine.media = media;
  watchCall(mine);
  const name = nameOf(current);
  $("callName").textContent = name;
  $("callText").textContent = `Incoming ${mine.video ? "video" : "voice"} call`;
  $("voiceAnswerButton").hidden = !mine.video;
  if ($("endDialog").open) $("endDialog").close();
  setAvatar($("callAvatar"), name);
  $("callDialog").showModal();
  beep();
  mine.ringer = setInterval(beep, 2000);
  mine.timeout = setTimeout(() => endCall("Missed call.", "ended"), 45000);
}

async function answerCall(withCamera) {
  const mine = call;
  if (!mine || mine.stream || !$("callDialog").open) return;
  clearInterval(mine.ringer);
  clearTimeout(mine.timeout);
  $("callDialog").close();
  if (!navigator.mediaDevices) return endCall("This browser cannot make calls here.", "failed");
  showCallPanel("Connecting...");

  let stream;
  try {
    // If the camera is not available, still answer with sound only.
    stream = await getMedia(mine.video && withCamera).catch(() => getMedia(false));
  } catch {
    if (call === mine) endCall("Allow access to your microphone to answer.", "failed");
    return;
  }
  if (call !== mine) return stream.getTracks().forEach((track) => track.stop());

  useStream(mine, stream);
  mine.timeout = setTimeout(() => endCall("Could not connect the call.", "failed"), 30000);
  mine.media.answer(stream);
}

// reason is sent to the other person; leave it out if they already know.
function endCall(message, reason) {
  const old = call;
  if (!old) return;
  call = null;
  clearInterval(old.ringer);
  clearInterval(old.clock);
  clearTimeout(old.timeout);
  if (reason && chatting) current.send({ type: "call-end", id: old.id, reason });
  if (old.stream) old.stream.getTracks().forEach((track) => track.stop());
  if (old.media) old.media.close();
  $("remoteVideo").srcObject = $("localVideo").srcObject = null;
  $("localVideo").classList.remove("rear");
  $("callPanel").hidden = true;
  setCallView(false);
  if ($("callDialog").open) $("callDialog").close();
  $("voiceButton").disabled = $("videoButton").disabled = false;
  if (message) addSystem(message);
}

function remoteCallEnd({ id, reason }) {
  if (!call || call.id !== id) return endedCalls.add(id);
  const messages = {
    declined: "Call declined.",
    busy: "Your friend is busy with another call. Try again.",
    cancelled: "Missed or cancelled call.",
    failed: "Your friend could not join the call.",
  };
  endCall(messages[reason] || "Call ended.");
}

// Switch my microphone or camera on and off. Each pair is [icon, text].
function toggleTracks(tracks, button, whenOn, whenOff) {
  tracks.forEach((track) => (track.enabled = !track.enabled));
  const off = Boolean(tracks[0]) && !tracks[0].enabled;
  setControl(button, off, ...(off ? whenOff : whenOn));
  sendCallState();
}

$("voiceButton").addEventListener("click", () => startCall(false));
$("videoButton").addEventListener("click", () => startCall(true));
$("answerButton").addEventListener("click", () => answerCall(true));
$("voiceAnswerButton").addEventListener("click", () => answerCall(false));
$("declineButton").addEventListener("click", () => endCall("You declined the call.", "declined"));
$("callDialog").addEventListener("cancel", (event) => {   // Escape key
  event.preventDefault();
  endCall("You declined the call.", "declined");
});
$("hangupButton").addEventListener("click", () => endCall("Call ended.", "ended"));
$("minimizeButton").addEventListener("click", () => {
  setCallView(false);
  $("messageInput").focus();
});
$("expandButton").addEventListener("click", () => setCallView(true));
document.querySelector(".call-info").addEventListener("click", () => {
  if (!isCallFull()) setCallView(true);
});
$("flipButton").addEventListener("click", flipCamera);
$("muteButton").addEventListener("click", () =>
  call && call.stream && toggleTracks(call.stream.getAudioTracks(), $("muteButton"),
    ["microphone", "Mute"], ["microphone-slash", "Unmute"]));
$("cameraButton").addEventListener("click", () => {
  if (!call || !call.stream) return;
  toggleTracks(call.stream.getVideoTracks(), $("cameraButton"),
    ["video", "Camera off"], ["video-slash", "Camera on"]);
  $("callPanel").classList.toggle("camera-off", $("cameraButton").getAttribute("aria-pressed") === "true");
});

// Tap the small video to swap the two pictures. Any tap also retries blocked sound.
$("callPanel").addEventListener("click", (event) => {
  if ($("remoteVideo").srcObject) $("remoteVideo").play().catch(() => {});
  if (event.target.tagName === "VIDEO") $("callPanel").classList.toggle("swapped");
});

/* ---------- Leaving the page ---------- */

// Warn before a refresh or close would erase the chat.
window.addEventListener("beforeunload", (event) => {
  if (!$("chatScreen").hidden) {
    event.preventDefault();
    event.returnValue = "";
  }
});

// Tell the other side and free the username when the tab closes.
window.addEventListener("pagehide", () => {
  if (peer) peer.destroy();
});

// If the browser restores this page from its back/forward cache, start fresh.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});

checkLogin();
