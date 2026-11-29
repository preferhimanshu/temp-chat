// Notifications and installing the app.

const secure = window.isSecureContext && location.protocol !== "file:";
let worker = null;

if (secure && "serviceWorker" in navigator) {
  worker = navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).catch(() => null);
}

/* ---------- Notifications ---------- */

function showNotifyButton() {
  const button = $("notifyButton");
  button.hidden = !("Notification" in window);
  if (button.hidden) return;
  const state = Notification.permission;
  const [icon, text] = {
    granted: ["bell", "Notifications on"],
    denied: ["bell-slash", "Notifications blocked"],
  }[state] || ["bell", "Turn on notifications"];
  setLabel(button, icon, text);
  button.disabled = state === "granted";
}

$("notifyButton").addEventListener("click", async () => {
  if (Notification.permission === "denied") {
    return toast("Allow notifications for this site in your browser settings, then reload.");
  }
  await Notification.requestPermission();
  showNotifyButton();
});

// Only notify when the app is not on screen.
async function notify(title, body, tag) {
  if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
  const options = { body: body.slice(0, 120), tag, renotify: true, icon: "icons/icon-192.png", badge: "icons/badge.png" };
  try {
    const registration = await worker;
    if (!document.hidden) return;
    if (registration) await registration.showNotification(title, options);
    else new Notification(title, options);
  } catch {
    // Some browsers refuse notifications. The app works without them.
  }
}

async function clearNotifications(tag) {
  const registration = await worker;
  if (!registration) return;
  const list = await registration.getNotifications(tag ? { tag } : {});
  list.forEach((item) => item.close());
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    clearNotifications();
    showNotifyButton();
  }
});

/* ---------- Install as an app ---------- */

let installPrompt = null;
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isApple = /iPhone|iPad|iPod/i.test(navigator.userAgent);
const installButtons = document.querySelectorAll(".install");

function showInstall(on) {
  installButtons.forEach((button) => (button.hidden = !on || installed()));
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  showInstall(true);
});

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  showInstall(false);
});

installButtons.forEach((button) =>
  button.addEventListener("click", async () => {
    if (!installPrompt) return toast("In Safari, tap Share, then Add to Home Screen.");
    const prompt = installPrompt;
    installPrompt = null;
    showInstall(false);
    prompt.prompt();
  }));

// iPhones have no install pop-up, so show instructions instead.
if (isApple && secure) showInstall(true);
showNotifyButton();
