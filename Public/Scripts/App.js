import { Icon, Logo } from "./Icons.js";
import { ListConversations, GetConversation, SaveConversation, DeleteConversation, ClearConversations, GetSetting, SetSetting } from "./Store.js";
import { GetStatus, StreamChat, GenerateTitle } from "./Api.js";
import { RenderMarkdown, Highlight, Escape } from "./Markdown.js";
import { IsImage, IsText, ImageFileToDataUrl, ReadTextFile } from "./Media.js";
import { Camera } from "./Camera.js";

const $ = id => document.getElementById(id);

const El = {
  app: $("App"),
  sidebar: $("Sidebar"),
  scrim: $("Scrim"),
  history: $("History"),
  thread: $("Thread"),
  messages: $("Messages"),
  welcome: $("Welcome"),
  suggestions: $("Suggestions"),
  banner: $("Banner"),
  composer: $("Composer"),
  input: $("Input"),
  send: $("SendButton"),
  attachments: $("Attachments"),
  hint: $("ComposerHint"),
  plus: $("PlusButton"),
  attachMenu: $("AttachMenu"),
  cameraButton: $("CameraButton"),
  imageButton: $("ImageButton"),
  camera: $("Camera"),
  cameraVideo: $("CameraVideo"),
  cameraFlash: $("CameraFlash"),
  cameraMessage: $("CameraMessage"),
  cameraMessageText: $("CameraMessageText"),
  shutter: $("CameraShutter"),
  flip: $("CameraFlip"),
  scrollBottom: $("ScrollBottom"),
  modelButton: $("ModelButton"),
  modelCurrent: $("ModelCurrent"),
  modelMenu: $("ModelMenu"),
  itemMenu: $("ItemMenu"),
  settings: $("Settings"),
  confirm: $("Confirm"),
  viewer: $("Viewer"),
  toast: $("Toast"),
  captureInput: $("CaptureInput"),
  photoInput: $("PhotoInput"),
  fileInput: $("FileInput")
};

const State = {
  status: null,
  models: [],
  defaultModel: null,
  visionModel: null,
  selectedModel: GetSetting("model", null),
  list: [],
  current: null,
  cache: new Map(),
  streams: new Map(),
  attachments: [],
  replaceId: null,
  stick: true,
  menuTarget: null,
  renamingId: null
};

const Coarse = matchMedia("(pointer: coarse)").matches;
const Desktop = matchMedia("(min-width: 900px)");
const camera = new Camera({ video: El.cameraVideo, onState: CameraState });

function Uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, "");
}

function ApplyIcons(root = document) {
  for (const node of root.querySelectorAll("[data-icon]")) {
    const size = node.classList.contains("tool") ? 22 : node.closest(".camera-message") ? 28 : 20;
    node.insertAdjacentHTML("afterbegin", Icon(node.dataset.icon, size));
    node.removeAttribute("data-icon");
  }
}

let toastTimer = 0;
function Toast(message) {
  El.toast.textContent = message;
  El.toast.hidden = false;
  El.toast.style.animation = "none";
  void El.toast.offsetWidth;
  El.toast.style.animation = "";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (El.toast.hidden = true), 2800);
}

async function CopyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {}
    area.remove();
    return ok;
  }
}

function ModelById(id) {
  return State.models.find(m => m.id === id) || null;
}

function ModelLabel(id) {
  const model = ModelById(id);
  return model ? model.label : id || "";
}

function ApplyTheme() {
  const value = GetSetting("theme", "dark");
  const resolved = value === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : value;
  document.documentElement.dataset.theme = resolved;
  document.querySelector('meta[name="theme-color"]').content = resolved === "light" ? "#fafafb" : "#0c0d0f";
  for (const button of document.querySelectorAll("[data-theme-value]")) button.setAttribute("aria-checked", String(button.dataset.themeValue === value));
}

function UpdateViewport() {
  const vv = window.visualViewport;
  if (vv && vv.scale > 1.01) return;
  const height = vv ? vv.height : window.innerHeight;
  El.app.style.setProperty("--vv-height", height + "px");
  El.app.style.setProperty("--vv-top", (vv ? Math.max(0, vv.offsetTop) : 0) + "px");
  El.app.classList.toggle("keyboard-open", !!vv && window.innerHeight - vv.height > 140);
  if (window.scrollY) window.scrollTo(0, 0);
  if (State.stick) ScrollToBottom(false);
}

function IsStreaming(conversationId) {
  return State.streams.has(conversationId);
}

function IsAtBottom() {
  const t = El.thread;
  return t.scrollHeight - t.scrollTop - t.clientHeight < 64;
}

function ScrollToBottom(smooth) {
  El.thread.scrollTo({ top: El.thread.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

function UpdateScrollButton() {
  const has = !!(State.current && State.current.messages.length);
  El.scrollBottom.hidden = !has || State.stick || IsAtBottom();
}

function RenderSuggestions() {
  const items = [
    { icon: "message-square", text: "Explain how compound interest works", prompt: "Explain how compound interest works, with a simple example." },
    { icon: "pencil", text: "Write a follow-up email after an interview", prompt: "Write a short, friendly follow-up email to send after a job interview." },
    { icon: "camera", text: "Identify something with your camera", prompt: "What is in this picture?", action: "camera" },
    { icon: "file-text", text: "Summarize a document", prompt: "Summarize this document in a few bullet points.", action: "files" }
  ];
  El.suggestions.innerHTML = items
    .map((item, i) => `<button class="suggestion" type="button" data-index="${i}">${Icon(item.icon, 20)}<span>${Escape(item.text)}</span></button>`)
    .join("");
  El.suggestions.onclick = event => {
    const button = event.target.closest(".suggestion");
    if (!button) return;
    const item = items[Number(button.dataset.index)];
    if (item.action === "camera") {
      SetInput(item.prompt);
      OpenCamera();
    } else if (item.action === "files") {
      SetInput(item.prompt);
      El.fileInput.click();
    } else {
      SetInput(item.prompt);
      Send();
    }
  };
}

function SetInput(text) {
  El.input.value = text;
  ResizeInput();
  UpdateComposer();
}

function ResizeInput() {
  El.input.style.height = "auto";
  El.input.style.height = El.input.scrollHeight + "px";
}

function RenderHistory() {
  if (!State.list.length) {
    El.history.innerHTML = `<div class="history-empty">Your conversations will appear here.</div>`;
    return;
  }
  El.history.innerHTML = State.list
    .map(item => {
      const active = State.current && State.current.id === item.id;
      const classes = ["history-item", active ? "active" : "", IsStreaming(item.id) ? "generating" : ""].join(" ");
      return `<div class="${classes}" data-id="${item.id}"><button class="history-link" type="button" title="${Escape(item.title)}">${Escape(item.title)}</button><button class="history-more" type="button" aria-label="Options for ${Escape(item.title)}" aria-haspopup="menu">${Icon("ellipsis", 18)}</button></div>`;
    })
    .join("");
}

async function RefreshList() {
  State.list = await ListConversations();
  RenderHistory();
}

function OpenDrawer() {
  El.app.classList.add("drawer-open");
}

function CloseDrawer() {
  El.app.classList.remove("drawer-open");
}

function ToggleSidebar() {
  if (Desktop.matches) {
    const collapsed = !El.app.classList.contains("sidebar-collapsed");
    El.app.classList.toggle("sidebar-collapsed", collapsed);
    SetSetting("sidebarCollapsed", collapsed);
  } else {
    El.app.classList.contains("drawer-open") ? CloseDrawer() : OpenDrawer();
  }
}

function NewChat() {
  State.current = null;
  RenderThread();
  RenderHistory();
  CloseDrawer();
  if (!Coarse) El.input.focus();
}

async function OpenConversation(id) {
  CloseDrawer();
  if (State.current && State.current.id === id) return;
  let conversation = State.cache.get(id);
  if (!conversation) {
    conversation = await GetConversation(id);
    if (!conversation) {
      Toast("That conversation could not be found.");
      await RefreshList();
      return;
    }
  }
  State.current = conversation;
  RenderThread();
  RenderHistory();
}

function RenderThread() {
  const conversation = State.current;
  El.messages.innerHTML = "";
  El.app.classList.toggle("has-messages", !!(conversation && conversation.messages.length));
  if (conversation) {
    const fragment = document.createDocumentFragment();
    for (const message of conversation.messages) fragment.appendChild(CreateMessage(conversation, message));
    El.messages.appendChild(fragment);
    Highlight(El.messages);
  }
  State.stick = true;
  ScrollToBottom(false);
  UpdateComposer();
  UpdateScrollButton();
}

function CreateMessage(conversation, message) {
  const node = document.createElement("div");
  node.className = "message " + message.role;
  node.dataset.id = message.id;
  if (message.role === "user") {
    let html = "";
    const images = message.images || [];
    if (images.length) {
      html += `<div class="message-images${images.length === 1 ? " single" : ""}">${images
        .map((url, i) => `<button type="button" data-view="${i}" aria-label="View image ${i + 1}"><img src="${url}" alt="Attached image ${i + 1}" loading="lazy"></button>`)
        .join("")}</div>`;
    }
    const files = message.files || [];
    if (files.length) {
      html += `<div class="message-files">${files.map(f => `<span class="file-chip">${Icon("file-text", 16)}<span>${Escape(f.name)}</span></span>`).join("")}</div>`;
    }
    if (message.content) html += `<div class="bubble"></div>`;
    node.innerHTML = html;
    if (message.content) node.querySelector(".bubble").textContent = message.content;
  } else {
    node.innerHTML = `<div class="avatar">${Logo(28)}</div><div class="assistant-body"></div>`;
    PaintAssistant(node, conversation, message);
  }
  return node;
}

function PaintAssistant(node, conversation, message) {
  const streaming = IsStreaming(conversation.id) && State.streams.get(conversation.id).messageId === message.id;
  node.classList.toggle("streaming", streaming);
  const body = node.querySelector(".assistant-body");
  let html = "";
  if (message.content) html += `<div class="markdown">${RenderMarkdown(message.content)}</div>`;
  else if (streaming) html += `<span class="thinking">Thinking</span>`;
  if (message.error) {
    html += `<div class="error-card">${Icon("circle-alert", 18)}<div><p>${Escape(message.error)}</p><button class="text-button" type="button" data-action="retry">Try again</button></div></div>`;
  }
  if (!streaming && message.stopped) html += `<div class="message-note">${message.content ? "You stopped this response." : "Response stopped."}</div>`;
  if (!streaming && message.truncated) html += `<div class="message-note">This response reached the length limit.</div>`;
  if (!streaming && !message.error) {
    const last = conversation.messages[conversation.messages.length - 1] === message;
    html += `<div class="actions">`;
    if (message.content) html += `<button class="action" type="button" data-action="copy" aria-label="Copy response">${Icon("copy", 17)}</button>`;
    if (last) html += `<button class="action" type="button" data-action="regenerate" aria-label="Regenerate response">${Icon("refresh-cw", 17)}</button>`;
    if (message.modelLabel) html += `<span class="action-model">${Escape(message.modelLabel)}</span>`;
    html += `</div>`;
  }
  body.innerHTML = html;
}

function PaintStream(conversation, message) {
  if (!State.current || State.current.id !== conversation.id) return;
  const node = El.messages.querySelector(`.message[data-id="${message.id}"]`);
  if (!node) return;
  const body = node.querySelector(".assistant-body");
  if (message.content) {
    let md = body.querySelector(".markdown");
    if (!md) {
      body.innerHTML = `<div class="markdown"></div>`;
      md = body.firstChild;
    }
    md.innerHTML = RenderMarkdown(message.content);
  }
  if (State.stick) ScrollToBottom(false);
  UpdateScrollButton();
}

function RepaintMessage(conversation, message) {
  if (!State.current || State.current.id !== conversation.id) return;
  const node = El.messages.querySelector(`.message[data-id="${message.id}"]`);
  if (!node) return;
  PaintAssistant(node, conversation, message);
  Highlight(node);
  const previous = node.previousElementSibling;
  if (previous && previous.classList.contains("assistant")) {
    const prior = conversation.messages.find(m => m.id === previous.dataset.id);
    if (prior) PaintAssistant(previous, conversation, prior);
  }
}

function ImageAttachmentsReady() {
  return State.attachments.every(a => !a.loading);
}

function UpdateComposer() {
  const streaming = State.current && IsStreaming(State.current.id);
  const hasContent = El.input.value.trim().length > 0 || State.attachments.length > 0;
  El.send.classList.toggle("stop", !!streaming);
  El.send.innerHTML = Icon(streaming ? "square" : "arrow-up", streaming ? 16 : 20);
  El.send.setAttribute("aria-label", streaming ? "Stop generating" : "Send");
  El.send.disabled = !streaming && (!hasContent || !ImageAttachmentsReady());
}

function RenderAttachments() {
  const items = State.attachments;
  El.attachments.hidden = !items.length;
  El.attachments.innerHTML = items
    .map(a => {
      const inner = a.kind === "image"
        ? `<button class="attachment-thumb" type="button" data-replace="${a.id}" aria-label="Replace image">${a.url ? `<img src="${a.url}" alt="">` : ""}</button>`
        : `<span class="file-chip">${Icon("file-text", 18)}<span>${Escape(a.name)}</span></span>`;
      return `<div class="attachment${a.loading ? " loading" : ""}" data-id="${a.id}">${inner}<button class="attachment-remove" type="button" data-remove="${a.id}" aria-label="Remove ${Escape(a.name || "attachment")}">${Icon("x", 13)}</button></div>`;
    })
    .join("");
  const hasImages = items.some(a => a.kind === "image");
  const selected = ModelById(State.selectedModel);
  const vision = ModelById(State.visionModel);
  if (hasImages && selected && !selected.vision && vision) {
    El.hint.hidden = false;
    El.hint.innerHTML = `${Icon("info", 14)}<span>${Escape(selected.label)} can't see images, so ${Escape(vision.label)} will answer this.</span>`;
  } else {
    El.hint.hidden = true;
  }
  UpdateComposer();
}

function MaxImages() {
  const selected = ModelById(State.selectedModel);
  const model = selected && selected.vision ? selected : ModelById(State.visionModel);
  return model ? model.maxImages || 3 : 3;
}

async function AddImageFile(file, replaceId) {
  const existing = replaceId ? State.attachments.find(a => a.id === replaceId) : null;
  if (!existing && State.attachments.filter(a => a.kind === "image").length >= MaxImages()) {
    Toast(`You can attach up to ${MaxImages()} images per message.`);
    return;
  }
  const item = existing || { id: Uid(), kind: "image" };
  item.loading = true;
  item.name = file.name || "Photo";
  if (!existing) State.attachments.push(item);
  RenderAttachments();
  try {
    item.url = await ImageFileToDataUrl(file);
    item.loading = false;
  } catch (err) {
    State.attachments = State.attachments.filter(a => a !== item);
    Toast(err.message);
  }
  RenderAttachments();
}

function AddImageUrl(url) {
  if (State.attachments.filter(a => a.kind === "image").length >= MaxImages()) {
    Toast(`You can attach up to ${MaxImages()} images per message.`);
    return;
  }
  State.attachments.push({ id: Uid(), kind: "image", url, name: "Photo", loading: false });
  RenderAttachments();
}

async function AddFiles(fileList, replaceId = null) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (IsImage(file)) {
      await AddImageFile(file, replaceId);
      replaceId = null;
    } else if (IsText(file)) {
      if (State.attachments.filter(a => a.kind === "file").length >= 5) {
        Toast("You can attach up to 5 files per message.");
        continue;
      }
      try {
        const data = await ReadTextFile(file);
        State.attachments.push({ id: Uid(), kind: "file", ...data });
        if (data.truncated) Toast(`${file.name} is long, so only the first part was attached.`);
        RenderAttachments();
      } catch (err) {
        Toast(err.message);
      }
    } else {
      Toast(`${file.name} can't be attached. Images and text files are supported.`);
    }
  }
}

function CameraState({ state, message, canFlip }) {
  El.shutter.disabled = state !== "live";
  El.flip.disabled = state !== "live" || !canFlip;
  El.cameraMessage.hidden = state !== "error";
  El.cameraVideo.hidden = state === "error";
  if (state === "error") El.cameraMessageText.textContent = message;
}

function OpenCamera() {
  CloseMenus();
  if (!Camera.Supported()) {
    El.captureInput.click();
    return;
  }
  El.camera.hidden = false;
  El.app.classList.add("camera-open");
  El.cameraButton.classList.add("active");
  El.cameraButton.setAttribute("aria-pressed", "true");
  camera.Start();
}

function CloseCamera() {
  if (El.camera.hidden) return;
  camera.Stop();
  El.camera.hidden = true;
  El.app.classList.remove("camera-open");
  El.cameraButton.classList.remove("active");
  El.cameraButton.setAttribute("aria-pressed", "false");
}

function TakePhoto() {
  const url = camera.Capture();
  if (!url) return;
  El.cameraFlash.classList.remove("on");
  void El.cameraFlash.offsetWidth;
  El.cameraFlash.classList.add("on");
  AddImageUrl(url);
  setTimeout(CloseCamera, 180);
}

function CloseMenus() {
  El.attachMenu.hidden = true;
  El.plus.setAttribute("aria-expanded", "false");
  El.modelMenu.hidden = true;
  El.modelButton.setAttribute("aria-expanded", "false");
  El.itemMenu.hidden = true;
  for (const node of document.querySelectorAll('.history-more[aria-expanded="true"]')) node.setAttribute("aria-expanded", "false");
  State.menuTarget = null;
}

function PlaceMenu(menu, anchor, align = "left") {
  const rect = anchor.getBoundingClientRect();
  menu.hidden = false;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  let left = align === "right" ? rect.right - width : rect.left;
  left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
  let top = rect.bottom + 6;
  const limit = (window.visualViewport ? window.visualViewport.height : window.innerHeight) - 12;
  if (top + height > limit) top = Math.max(12, rect.top - height - 6);
  menu.style.left = left + "px";
  menu.style.top = top + "px";
}

function RenderModelMenu() {
  const unavailable = new Set((State.status && State.status.unavailable) || []);
  El.modelMenu.innerHTML =
    `<div class="menu-caption">Model</div>` +
    State.models
      .map(m => {
        const selected = m.id === State.selectedModel;
        return `<button class="menu-item model-option" type="button" role="option" aria-selected="${selected}" data-model="${Escape(m.id)}"${unavailable.has(m.id) ? " disabled" : ""}><span class="model-option-text"><span class="model-option-name">${Escape(m.label)}${m.vision ? `<span class="badge">Vision</span>` : ""}${unavailable.has(m.id) ? `<span class="badge">Unavailable</span>` : ""}</span>${m.description ? `<span class="model-option-desc">${Escape(m.description)}</span>` : ""}</span><span class="check">${Icon("check", 18)}</span></button>`;
      })
      .join("");
}

function SelectModel(id) {
  State.selectedModel = id;
  SetSetting("model", id);
  El.modelCurrent.textContent = ModelLabel(id);
  RenderAttachments();
  UpdateSettingsModels();
}

async function LoadStatus(refresh = false) {
  try {
    const status = await GetStatus(refresh);
    State.status = status;
    State.models = status.available || [];
    State.defaultModel = status.models ? status.models.chat : null;
    State.visionModel = status.models ? status.models.vision : null;
    if (!ModelById(State.selectedModel)) State.selectedModel = State.defaultModel;
    El.modelCurrent.textContent = ModelLabel(State.selectedModel);
  } catch {
    State.status = { ok: false, state: "unreachable", message: "The Beyond server could not be reached." };
  }
  UpdateBanner();
  UpdateSettingsStatus();
  UpdateSettingsModels();
  RenderAttachments();
}

function UpdateBanner() {
  let message = "";
  if (!navigator.onLine) message = "You're offline. You can read past conversations, but new messages need a connection.";
  else if (State.status && State.status.state === "unconfigured") message = "Beyond isn't connected yet. Add a Groq API key to groq.json on the server.";
  else if (State.status && !State.status.ok && State.status.state !== "connected") message = State.status.message || "The AI service is unavailable.";
  El.banner.hidden = !message;
  if (message) El.banner.innerHTML = `${Icon(navigator.onLine ? "circle-alert" : "wifi-off", 18)}<span>${Escape(message)}</span>`;
}

function UpdateSettingsStatus(busy = false) {
  const dot = $("StatusDot");
  const status = State.status;
  dot.className = "status-dot" + (busy ? " busy" : "");
  if (busy || !status) {
    $("StatusTitle").textContent = "Checking connection";
    $("StatusDetail").textContent = "";
    return;
  }
  if (status.state === "connected") {
    const warn = status.message && status.message !== "Connected";
    dot.classList.add(warn ? "warn" : "ok");
    $("StatusTitle").textContent = "Connected to Groq";
    $("StatusDetail").textContent = (warn ? status.message + ". " : "") + (status.latency ? `Responded in ${status.latency} ms` : "");
  } else {
    dot.classList.add("bad");
    $("StatusTitle").textContent = status.state === "unconfigured" ? "Not configured" : "Not connected";
    $("StatusDetail").textContent = status.message || "";
  }
  if (status.version) $("AppVersion").textContent = status.version;
}

function UpdateSettingsModels() {
  const describe = id => (id ? `${ModelLabel(id)} (${id})` : "Not configured");
  $("ChatModelInfo").textContent = describe(State.defaultModel);
  $("VisionModelInfo").textContent = describe(State.visionModel);
  $("SelectedModelInfo").textContent = describe(State.selectedModel);
}

async function OpenSettings() {
  CloseMenus();
  CloseDrawer();
  ApplyTheme();
  UpdateSettingsModels();
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  $("InstallTitle").textContent = standalone ? "Installed" : "Install Beyond";
  $("InstallDetail").textContent = standalone
    ? "Beyond is running as an app on this device."
    : ios
      ? "In Safari, tap Share, then Add to Home Screen."
      : "Use your browser's Install app option to add Beyond to this device.";
  const count = State.list.length;
  let storage = `${count} conversation${count === 1 ? "" : "s"}`;
  try {
    const estimate = await navigator.storage.estimate();
    if (estimate.usage) storage += ` · ${(estimate.usage / 1048576).toFixed(1)} MB used`;
  } catch {}
  $("StorageInfo").textContent = storage;
  El.settings.showModal();
  UpdateSettingsStatus(true);
  await LoadStatus(true);
}

function AskConfirm(title, text, okLabel) {
  $("ConfirmTitle").textContent = title;
  $("ConfirmText").textContent = text;
  $("ConfirmOk").textContent = okLabel;
  El.confirm.showModal();
  return new Promise(resolve => {
    const finish = value => {
      $("ConfirmOk").onclick = $("ConfirmCancel").onclick = El.confirm.onclose = null;
      if (El.confirm.open) El.confirm.close();
      resolve(value);
    };
    $("ConfirmOk").onclick = () => finish(true);
    $("ConfirmCancel").onclick = () => finish(false);
    El.confirm.onclose = () => finish(false);
  });
}

function TitleFrom(text, attachments) {
  const source = text.trim() || (attachments.some(a => a.kind === "image") ? "Image" : attachments[0] ? attachments[0].name : "New chat");
  const clean = source.replace(/\s+/g, " ");
  return clean.length > 42 ? clean.slice(0, 40).trimEnd() + "…" : clean;
}

async function Send() {
  const text = El.input.value.trim();
  if (State.current && IsStreaming(State.current.id)) return;
  if (!text && !State.attachments.length) return;
  if (!ImageAttachmentsReady()) return;
  CloseCamera();
  CloseMenus();

  let conversation = State.current;
  const now = Date.now();
  if (!conversation) {
    conversation = { id: Uid(), title: TitleFrom(text, State.attachments), createdAt: now, updatedAt: now, messages: [] };
    State.current = conversation;
  }
  const user = {
    id: Uid(),
    role: "user",
    content: text,
    images: State.attachments.filter(a => a.kind === "image").map(a => a.url),
    files: State.attachments.filter(a => a.kind === "file").map(a => ({ name: a.name, size: a.size, text: a.text })),
    createdAt: now
  };
  const assistant = { id: Uid(), role: "assistant", content: "", createdAt: now };
  conversation.messages.push(user, assistant);
  conversation.updatedAt = now;
  State.cache.set(conversation.id, conversation);

  State.attachments = [];
  El.input.value = "";
  ResizeInput();
  RenderAttachments();
  if (Coarse) El.input.blur();

  El.app.classList.add("has-messages");
  El.messages.appendChild(CreateMessage(conversation, user));
  El.messages.appendChild(CreateMessage(conversation, assistant));
  const previous = El.messages.querySelector(`.message[data-id="${assistant.id}"]`).previousElementSibling?.previousElementSibling;
  if (previous && previous.classList.contains("assistant")) {
    const prior = conversation.messages.find(m => m.id === previous.dataset.id);
    if (prior) PaintAssistant(previous, conversation, prior);
  }
  State.stick = true;
  try {
    await SaveConversation(conversation);
  } catch {
    Toast("This conversation could not be saved on this device.");
  }
  await RefreshList();
  Generate(conversation, assistant);
}

function BuildHistory(conversation, message) {
  const index = conversation.messages.indexOf(message);
  const source = conversation.messages.slice(0, index).filter(m => m.role === "user" || (m.content && !m.error));
  let imagesLeft = MaxImages();
  let budget = 3600000;
  const history = [];
  for (let i = source.length - 1; i >= 0; i--) {
    const m = source[i];
    if (m.role === "assistant") {
      budget -= m.content.length;
      if (budget < 0 && history.length) break;
      history.unshift({ role: "assistant", content: m.content });
      continue;
    }
    const images = m.images || [];
    const kept = [];
    let omitted = 0;
    for (let j = images.length - 1; j >= 0; j--) {
      if (imagesLeft > 0 && budget - images[j].length > 0) {
        kept.unshift(images[j]);
        budget -= images[j].length;
        imagesLeft--;
      } else omitted++;
    }
    const files = (m.files || []).map(f => ({ name: f.name, text: f.text }));
    budget -= (m.content || "").length + files.reduce((sum, f) => sum + f.text.length, 0);
    if (budget < 0 && history.length) break;
    history.unshift({ role: "user", content: m.content, images: kept, omittedImages: omitted, files });
  }
  return history;
}

async function Generate(conversation, message) {
  const history = BuildHistory(conversation, message);

  const controller = new AbortController();
  State.streams.set(conversation.id, { controller, messageId: message.id });
  Object.assign(message, { content: "", error: null, stopped: false, truncated: false, modelLabel: null, model: null });
  RepaintMessage(conversation, message);
  if (State.current === conversation) {
    const node = El.messages.querySelector(`.message[data-id="${message.id}"]`);
    if (node) node.classList.add("streaming");
  }
  UpdateComposer();
  RenderHistory();
  ScrollToBottom(true);

  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      PaintStream(conversation, message);
    });
  };

  try {
    await StreamChat({
      model: State.selectedModel,
      messages: history,
      signal: controller.signal,
      onEvent(event) {
        if (event.t === "model") {
          message.model = event.v;
          message.modelLabel = event.label;
        } else if (event.t === "content") {
          message.content += event.v;
          schedule();
        } else if (event.t === "error") {
          message.error = event.v;
        } else if (event.t === "done") {
          if (event.finish === "length") message.truncated = true;
          if (!message.content && !message.error) message.error = "The model returned an empty response. Try again or pick another model.";
        }
      }
    });
  } catch (err) {
    if (err.name === "AbortError") message.stopped = true;
    else message.error = err.message || "Something went wrong.";
  }
  cancelAnimationFrame(frame);
  State.streams.delete(conversation.id);
  conversation.updatedAt = Date.now();
  RepaintMessage(conversation, message);
  if (State.current === conversation) UpdateComposer();
  const exists = State.list.some(item => item.id === conversation.id) || State.current === conversation;
  if (exists) {
    try {
      await SaveConversation(conversation);
    } catch {
      Toast("This conversation could not be saved on this device.");
    }
  }
  await RefreshList();
  if (!State.streams.size) State.cache.forEach((value, key) => value !== State.current && State.cache.delete(key));
  if (exists && !conversation.titled && message.content && !message.error) NameConversation(conversation);
}

async function NameConversation(conversation) {
  const first = conversation.messages.find(m => m.role === "user");
  const reply = conversation.messages.find(m => m.role === "assistant" && m.content);
  if (!first || !reply) return;
  conversation.titled = true;
  const prompt = first.content || (first.images && first.images.length ? "[The user shared an image]" : first.files && first.files[0] ? `[The user shared ${first.files[0].name}]` : "");
  try {
    const title = await GenerateTitle(prompt, reply.content);
    if (!State.list.some(item => item.id === conversation.id)) return;
    if (State.renamingId === conversation.id) return;
    conversation.title = title;
    await SaveConversation(conversation);
    await RefreshList();
  } catch {}
}

function Stop() {
  if (!State.current) return;
  const stream = State.streams.get(State.current.id);
  if (stream) stream.controller.abort();
}

function Regenerate(messageId) {
  const conversation = State.current;
  if (!conversation || IsStreaming(conversation.id)) return;
  const message = conversation.messages.find(m => m.id === messageId);
  if (!message || conversation.messages[conversation.messages.length - 1] !== message) return;
  State.stick = true;
  Generate(conversation, message);
}

function StartRename(id) {
  const row = El.history.querySelector(`.history-item[data-id="${id}"]`);
  const item = State.list.find(i => i.id === id);
  if (!row || !item) return;
  State.renamingId = id;
  const input = document.createElement("input");
  input.className = "history-rename";
  input.value = item.title;
  input.maxLength = 80;
  input.setAttribute("aria-label", "Conversation name");
  row.replaceChildren(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async save => {
    if (done) return;
    done = true;
    State.renamingId = null;
    const title = input.value.trim();
    if (save && title && title !== item.title) {
      const conversation = State.cache.get(id) || (State.current && State.current.id === id ? State.current : await GetConversation(id));
      if (conversation) {
        conversation.title = title;
        conversation.titled = true;
        await SaveConversation(conversation);
      }
    }
    await RefreshList();
  };
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
}

async function RemoveConversation(id) {
  const item = State.list.find(i => i.id === id);
  const ok = await AskConfirm("Delete conversation?", `"${item ? item.title : "This conversation"}" will be permanently removed from this device.`, "Delete");
  if (!ok) return;
  const stream = State.streams.get(id);
  if (stream) stream.controller.abort();
  State.cache.delete(id);
  State.list = State.list.filter(i => i.id !== id);
  await DeleteConversation(id);
  if (State.current && State.current.id === id) NewChat();
  await RefreshList();
  Toast("Conversation deleted");
}

async function ClearAll() {
  const ok = await AskConfirm("Clear all conversations?", "Every conversation on this device will be permanently deleted. This can't be undone.", "Clear all");
  if (!ok) return;
  for (const stream of State.streams.values()) stream.controller.abort();
  State.list = [];
  State.cache.clear();
  await ClearConversations();
  NewChat();
  await RefreshList();
  $("StorageInfo").textContent = "0 conversations";
  Toast("All conversations cleared");
}

function OpenViewer(url) {
  $("ViewerImage").src = url;
  El.viewer.showModal();
}

function Bind() {
  $("MenuButton").addEventListener("click", () => {
    if (Desktop.matches) {
      El.app.classList.remove("sidebar-collapsed");
      SetSetting("sidebarCollapsed", false);
    } else OpenDrawer();
  });
  $("SidebarClose").addEventListener("click", ToggleSidebar);
  El.scrim.addEventListener("click", CloseDrawer);
  $("SidebarNew").addEventListener("click", NewChat);
  $("TopNew").addEventListener("click", NewChat);
  $("SidebarSettings").addEventListener("click", OpenSettings);
  $("SettingsClose").addEventListener("click", () => El.settings.close());
  El.settings.addEventListener("click", event => {
    if (event.target === El.settings) El.settings.close();
  });
  $("StatusRefresh").addEventListener("click", async () => {
    UpdateSettingsStatus(true);
    await LoadStatus(true);
  });
  $("ClearHistory").addEventListener("click", ClearAll);
  $("ThemeControl").addEventListener("click", event => {
    const button = event.target.closest("[data-theme-value]");
    if (!button) return;
    SetSetting("theme", button.dataset.themeValue);
    ApplyTheme();
  });
  matchMedia("(prefers-color-scheme: light)").addEventListener("change", ApplyTheme);

  El.viewer.addEventListener("click", () => El.viewer.close());

  El.history.addEventListener("click", event => {
    const row = event.target.closest(".history-item");
    if (!row || event.target.closest(".history-rename")) return;
    const more = event.target.closest(".history-more");
    if (more) {
      event.stopPropagation();
      const open = !El.itemMenu.hidden && State.menuTarget === row.dataset.id;
      CloseMenus();
      if (open) return;
      State.menuTarget = row.dataset.id;
      more.setAttribute("aria-expanded", "true");
      PlaceMenu(El.itemMenu, more, "right");
      return;
    }
    if (event.target.closest(".history-link")) OpenConversation(row.dataset.id);
  });
  El.itemMenu.addEventListener("click", event => {
    const item = event.target.closest("[data-action]");
    if (!item) return;
    const id = State.menuTarget;
    CloseMenus();
    if (item.dataset.action === "rename") StartRename(id);
    else if (item.dataset.action === "delete") RemoveConversation(id);
  });

  El.modelButton.addEventListener("click", event => {
    event.stopPropagation();
    const open = !El.modelMenu.hidden;
    CloseMenus();
    if (open || !State.models.length) {
      if (!State.models.length) Toast("Models are unavailable until the server is connected.");
      return;
    }
    RenderModelMenu();
    El.modelButton.setAttribute("aria-expanded", "true");
    PlaceMenu(El.modelMenu, El.modelButton);
  });
  El.modelMenu.addEventListener("click", event => {
    const option = event.target.closest("[data-model]");
    if (!option || option.disabled) return;
    SelectModel(option.dataset.model);
    CloseMenus();
  });

  El.plus.addEventListener("click", event => {
    event.stopPropagation();
    const open = !El.attachMenu.hidden;
    CloseMenus();
    if (!open) {
      El.attachMenu.hidden = false;
      El.plus.setAttribute("aria-expanded", "true");
    }
  });
  El.attachMenu.addEventListener("click", event => {
    const item = event.target.closest("[data-action]");
    if (!item) return;
    CloseMenus();
    if (item.dataset.action === "camera") OpenCamera();
    else if (item.dataset.action === "photos") El.photoInput.click();
    else El.fileInput.click();
  });
  El.cameraButton.addEventListener("click", () => (El.camera.hidden ? OpenCamera() : CloseCamera()));
  El.imageButton.addEventListener("click", () => {
    CloseMenus();
    El.photoInput.click();
  });
  $("CameraClose").addEventListener("click", CloseCamera);
  $("CameraGallery").addEventListener("click", () => El.photoInput.click());
  $("CameraNative").addEventListener("click", () => El.captureInput.click());
  $("CameraLibrary").addEventListener("click", () => El.photoInput.click());
  El.shutter.addEventListener("click", TakePhoto);
  El.flip.addEventListener("click", () => camera.Flip());

  const onPick = input => async () => {
    const files = input.files;
    const replaceId = State.replaceId;
    State.replaceId = null;
    if (files && files.length) {
      CloseCamera();
      await AddFiles(files, replaceId);
    }
    input.value = "";
  };
  El.captureInput.addEventListener("change", onPick(El.captureInput));
  El.photoInput.addEventListener("change", onPick(El.photoInput));
  El.fileInput.addEventListener("change", onPick(El.fileInput));

  El.attachments.addEventListener("click", event => {
    const remove = event.target.closest("[data-remove]");
    if (remove) {
      State.attachments = State.attachments.filter(a => a.id !== remove.dataset.remove);
      RenderAttachments();
      return;
    }
    const replace = event.target.closest("[data-replace]");
    if (replace) {
      State.replaceId = replace.dataset.replace;
      El.photoInput.click();
    }
  });

  El.input.addEventListener("input", () => {
    ResizeInput();
    UpdateComposer();
  });
  El.input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !Coarse) {
      event.preventDefault();
      Send();
    }
  });
  El.input.addEventListener("paste", event => {
    const files = Array.from(event.clipboardData ? event.clipboardData.files : []);
    if (files.length) {
      event.preventDefault();
      AddFiles(files);
    }
  });
  El.composer.addEventListener("submit", event => {
    event.preventDefault();
    if (State.current && IsStreaming(State.current.id)) Stop();
    else Send();
  });
  El.composer.addEventListener("dragover", event => event.preventDefault());
  El.composer.addEventListener("drop", event => {
    event.preventDefault();
    if (event.dataTransfer && event.dataTransfer.files.length) AddFiles(event.dataTransfer.files);
  });

  El.messages.addEventListener("click", async event => {
    const codeCopy = event.target.closest(".code-copy");
    if (codeCopy) {
      const code = codeCopy.closest(".code-block").querySelector("code").textContent;
      if (await CopyText(code)) {
        const label = codeCopy.querySelector("span");
        label.textContent = "Copied";
        setTimeout(() => (label.textContent = "Copy"), 1600);
      }
      return;
    }
    const view = event.target.closest("[data-view]");
    if (view) {
      OpenViewer(view.querySelector("img").src);
      return;
    }
    const action = event.target.closest("[data-action]");
    if (!action || !State.current) return;
    const id = action.closest(".message").dataset.id;
    const message = State.current.messages.find(m => m.id === id);
    if (!message) return;
    if (action.dataset.action === "copy") {
      if (await CopyText(message.content)) {
        action.classList.add("done");
        action.innerHTML = Icon("check", 17);
        setTimeout(() => {
          action.classList.remove("done");
          action.innerHTML = Icon("copy", 17);
        }, 1600);
      }
    } else if (action.dataset.action === "regenerate" || action.dataset.action === "retry") {
      Regenerate(id);
    }
  });

  let lastTop = 0;
  El.thread.addEventListener("scroll", () => {
    const top = El.thread.scrollTop;
    if (IsAtBottom()) State.stick = true;
    else if (top < lastTop - 2) State.stick = false;
    lastTop = top;
    UpdateScrollButton();
  }, { passive: true });
  El.scrollBottom.addEventListener("click", () => {
    State.stick = true;
    ScrollToBottom(true);
  });

  document.addEventListener("click", event => {
    if (!event.target.closest(".menu") && !event.target.closest("#PlusButton") && !event.target.closest("#ModelButton") && !event.target.closest(".history-more")) CloseMenus();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    CloseMenus();
    CloseCamera();
    CloseDrawer();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) CloseCamera();
  });
  window.addEventListener("resize", () => {
    CloseMenus();
    UpdateViewport();
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", UpdateViewport);
    window.visualViewport.addEventListener("scroll", UpdateViewport);
  }
  window.addEventListener("online", () => {
    UpdateBanner();
    LoadStatus(true);
  });
  window.addEventListener("offline", UpdateBanner);
  Desktop.addEventListener("change", CloseDrawer);
}

async function Start() {
  ApplyIcons();
  $("SidebarBrand").innerHTML = `${Logo(26)}<span>Beyond</span>`;
  ApplyTheme();
  if (GetSetting("sidebarCollapsed", false)) El.app.classList.add("sidebar-collapsed");
  RenderSuggestions();
  Bind();
  UpdateViewport();
  UpdateComposer();
  try {
    await RefreshList();
  } catch {
    El.history.innerHTML = `<div class="history-empty">Conversation history is unavailable in this browser mode.</div>`;
  }
  RenderThread();
  LoadStatus();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/Worker.js").catch(() => {});
}

Start();
