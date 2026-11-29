// Nothing is saved: everything disappears when the tab is closed or refreshed.

const PREFIX = "tempchat-v1-";        // avoids clashes with other apps on the shared server
const MAX_FILE = 50 * 1024 * 1024;    // 50 MB

const $ = (id) => document.getElementById(id);

let peer = null;        // my online account
let current = null;     // connection I am requesting or chatting on
let incoming = null;    // request waiting for my answer
let chatting = false;
let timer = null;
let fileLinks = [];

function setStatus(text) {
  $("status").textContent = text;
}

function showScreen(id) {
  ["loginScreen", "searchScreen", "chatScreen"].forEach((screen) => {
    $(screen).hidden = screen !== id;
  });
}

function cleanName(value) {
  const name = value.trim().toLowerCase();
  return /^[a-z0-9]{3,20}$/.test(name) ? name : null;
}

const nameOf = (conn) => conn.peer.replace(PREFIX, "");

/* ---------- 1. Go online ---------- */

$("loginForm").addEventListener("submit", (event) => {
  event.preventDefault();

  const name = cleanName($("usernameInput").value);
  if (!name) return setStatus("Use 3 to 20 letters or numbers.");
  if (typeof Peer === "undefined") return setStatus("Could not load PeerJS. Check your internet and refresh.");

  $("loginButton").disabled = true;
  setStatus("Connecting...");
  peer = new Peer(PREFIX + name);

  peer.on("open", () => {
    $("myName").textContent = name;
    if (!current) showScreen("searchScreen");
    setStatus("");
  });

  peer.on("connection", handleRequest);

  // Lost the server: an open chat keeps working, but search needs the server.
  peer.on("disconnected", () => {
    const lost = peer;
    setTimeout(() => {
      if (lost === peer && !lost.destroyed && lost.disconnected) lost.reconnect();
    }, 3000);
  });

  peer.on("error", (error) => {
    if (error.type === "peer-unavailable") {
      endChat("User not found. Check the username and ask your friend to stay online.");
    } else if (error.type === "unavailable-id") {
      goOffline("That username is in use. Choose another or try again shortly.");
    } else if (!$("loginScreen").hidden) {
      goOffline("Could not connect. Check your internet and try again.");
    } else {
      setStatus("Connection problem: " + error.type);
    }
  });
});

function goOffline(message) {
  if (peer) peer.destroy();
  peer = null;
  $("loginButton").disabled = false;
  showScreen("loginScreen");
  setStatus(message);
}

/* ---------- 2. Send or receive a request ---------- */

$("searchForm").addEventListener("submit", (event) => {
  event.preventDefault();

  const name = cleanName($("friendInput").value);
  if (!name) return setStatus("Enter a valid username.");
  if (name === $("myName").textContent) return setStatus("That is your own username.");
  if (current || incoming) return setStatus("Finish the pending request first.");
  if (peer.disconnected) return setStatus("Reconnecting to the server. Try again in a moment.");

  $("connectButton").disabled = true;
  setStatus("Waiting for " + name + " to accept...");
  current = peer.connect(PREFIX + name, { reliable: true });
  listen(current);
  timer = setTimeout(() => endChat("No answer. Your friend may be busy, or the network blocked the connection."), 45000);
});

function handleRequest(conn) {
  // Only one chat or request at a time.
  if (current || incoming) {
    conn.on("open", () => refuse(conn, "busy"));
    return;
  }
  incoming = conn;
  listen(conn);
  conn.on("open", () => {
    if (incoming !== conn) return;
    $("requestName").textContent = nameOf(conn);
    $("requestBox").hidden = false;
  });
}

function refuse(conn, reason) {
  conn.send({ type: reason });
  setTimeout(() => conn.close(), 1000);   // give the reply time to arrive
}

$("acceptButton").addEventListener("click", () => {
  if (!incoming) return;
  current = incoming;
  incoming = null;
  current.send({ type: "accept" });
  startChat();
});

$("rejectButton").addEventListener("click", () => {
  if (!incoming) return;
  refuse(incoming, "reject");
  incoming = null;
  $("requestBox").hidden = true;
});

/* ---------- 3. Chat and files ---------- */

function listen(conn) {
  conn.on("data", (data) => {
    // Ignore anything from someone who is not my current connection.
    if (conn !== current || !data) return;

    if (!chatting) {
      // Only the person who sent the request can be waiting for these replies.
      if (data.type === "accept") startChat();
      if (data.type === "reject") endChat("Your request was rejected.");
      if (data.type === "busy") endChat("That user is busy. Try again later.");
      return;
    }

    if (data.type === "text" && typeof data.text === "string") {
      addMessage(data.text, false);
    }
    if (data.type === "file" && data.data && data.data.byteLength <= MAX_FILE) {
      addFile(String(data.name), data.data, false);
    }
  });

  const closed = () => {
    if (conn === current) {
      endChat(chatting ? "Chat ended." : "The request could not be completed.");
    } else if (conn === incoming) {
      incoming = null;
      $("requestBox").hidden = true;
    }
  };
  conn.on("close", closed);
  conn.on("error", closed);
  conn.on("iceStateChanged", (state) => {
    if (state === "failed" || state === "closed") closed();
  });
}

function startChat() {
  clearTimeout(timer);
  chatting = true;
  $("requestBox").hidden = true;
  $("friendName").textContent = nameOf(current);
  showScreen("chatScreen");
  setStatus("Connected.");
}

function endChat(message) {
  clearTimeout(timer);
  const old = current;
  current = null;
  chatting = false;
  if (old) old.close();

  // Erase the chat.
  fileLinks.forEach((url) => URL.revokeObjectURL(url));
  fileLinks = [];
  $("messages").textContent = "";
  $("messageInput").value = "";
  $("fileInput").value = "";
  $("connectButton").disabled = false;

  if (peer && $("loginScreen").hidden) showScreen("searchScreen");
  setStatus(message);
}

function addBubble(mine) {
  const bubble = document.createElement("div");
  bubble.className = mine ? "message mine" : "message";
  $("messages").appendChild(bubble);
  return bubble;
}

function scrollDown() {
  $("messages").scrollTop = $("messages").scrollHeight;
}

// textContent (not innerHTML) stops a friend from injecting code into the page.
function addMessage(text, mine) {
  addBubble(mine).textContent = text;
  scrollDown();
}

function addFile(name, data, mine) {
  const bubble = addBubble(mine);
  if (mine) {
    bubble.textContent = "📎 Sent: " + name;
  } else {
    const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
    fileLinks.push(url);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.textContent = "📎 Download " + name;
    bubble.appendChild(link);
  }
  scrollDown();
}

$("messageForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = $("messageInput").value.trim();
  if (!text || !chatting) return;
  current.send({ type: "text", text });
  addMessage(text, true);
  $("messageInput").value = "";
});

$("fileInput").addEventListener("change", async () => {
  const file = $("fileInput").files[0];
  $("fileInput").value = "";
  if (!file || !chatting) return;
  if (file.size > MAX_FILE) return setStatus("File is too big. The limit is 50 MB.");

  const conn = current;
  setStatus("Sending " + file.name + "...");
  try {
    const data = await file.arrayBuffer();
    if (conn !== current) return;       // chat ended while reading the file
    await conn.send({ type: "file", name: file.name, data });
    addFile(file.name, data, true);
    setStatus("File queued. Keep this tab open until your friend receives it.");
  } catch {
    setStatus("Could not send the file.");
  }
});

$("leaveButton").addEventListener("click", () => endChat("You left the chat."));

// Tell the other side and free the username when the tab closes.
window.addEventListener("pagehide", () => {
  if (peer) peer.destroy();
});

// If the browser restores this page from its back/forward cache, start fresh.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
