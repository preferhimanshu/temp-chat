// Screen sharing during a call. The screen travels as a second, one-way call.

// Phones and tablets generally cannot share their screen from a web page.
const canShareScreen = () =>
  Boolean(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) &&
  !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

async function toggleScreenShare() {
  const mine = call;
  if (!mine || !mine.clock || mine.sharingBusy) return;
  if (mine.myShare) return stopMyShare();

  mine.sharingBusy = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch {
    mine.sharingBusy = false;
    return toast("Screen sharing was not started.");
  }
  mine.sharingBusy = false;
  if (call !== mine || peer.disconnected) {
    stream.getTracks().forEach((track) => track.stop());
    if (call === mine) toast("Reconnecting to the server. Try again in a moment.");
    return;
  }

  const shareId = newId();
  const media = peer.call(current.peer, stream, { metadata: { kind: "screen", callId: mine.id, shareId } });
  if (!media) return stream.getTracks().forEach((track) => track.stop());
  mine.myShare = { id: shareId, media, stream };
  // The browser has its own "Stop sharing" button too.
  stream.getVideoTracks()[0].addEventListener("ended", () => call === mine && stopMyShare());
  showShareState();
}

function stopMyShare() {
  const share = call && call.myShare;
  if (!share) return;
  call.myShare = null;
  share.stream.getTracks().forEach((track) => track.stop());
  share.media.close();
  if (chatting) current.send({ type: "screen-stop", shareId: share.id });
  showShareState();
}

// My friend started sharing.
function handleScreen(media) {
  const { callId, shareId } = media.metadata;
  if (!chatting || media.peer !== current.peer || !call || call.id !== callId || endedCalls.has(shareId)) {
    return media.close();
  }
  const mine = call;
  stopTheirShare();
  const share = { id: shareId, media };
  mine.theirShare = share;
  media.on("stream", (stream) => {
    if (call !== mine || mine.theirShare !== share) return;
    $("screenVideo").srcObject = stream;
    $("screenVideo").play().catch(() => {});
    $("callPanel").classList.remove("swapped");
    showShareState();
    if (!isCallFull()) toast(`${nameOf(current)} is sharing their screen. Expand the call to see it.`);
  });
  media.answer();
}

function stopTheirShare() {
  const share = call && call.theirShare;
  if (!share) return;
  call.theirShare = null;
  share.media.close();
  $("screenVideo").srcObject = null;
  showShareState();
}

function remoteScreenStop({ shareId }) {
  if (call && call.theirShare && call.theirShare.id === shareId) stopTheirShare();
  else endedCalls.add(shareId);   // it stopped before it reached me
}

function showShareState() {
  const sharing = Boolean(call && call.myShare);
  const watching = Boolean(call && call.theirShare && $("screenVideo").srcObject);
  $("callPanel").classList.toggle("show-screen", watching);
  setControl($("shareButton"), sharing, "display", sharing ? "Stop share" : "Share");
  const notes = [];
  if (sharing) notes.push("You are sharing your screen");
  if (watching) notes.push(`Viewing ${nameOf(current)}'s screen`);
  $("shareStatus").textContent = notes.join(" · ");
  $("shareStatus").hidden = !notes.length;
}

// Called when the call ends.
function endScreenShare(old) {
  if (old.myShare) {
    old.myShare.stream.getTracks().forEach((track) => track.stop());
    old.myShare.media.close();
  }
  if (old.theirShare) old.theirShare.media.close();
  $("screenVideo").srcObject = null;
  $("shareStatus").hidden = true;
}

$("shareButton").addEventListener("click", toggleScreenShare);
