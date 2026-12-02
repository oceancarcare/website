(() => {
  "use strict";
  const OWNER = "oceancarcare";
  const REPO = "website";
  const BRANCH = "main";
  const ASSETS_DIR = "assets";
  const GALLERY_DIR = "assets/gallery";
  const MANIFEST = `${GALLERY_DIR}/gallery.json`;
  const API_ROOT = `https://api.github.com/repos/${OWNER}/${REPO}`;
  const IMAGE_EXTENSIONS = new Set(["avif", "bmp", "gif", "heic", "heif", "jpeg", "jpg", "png", "svg", "tif", "tiff", "webp"]);
  const VIDEO_EXTENSIONS = new Set(["mov", "mp4", "m4v", "webm"]);
  const MEDIA_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS]);
  const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
  const root = document.getElementById("admin-root");
  const state = {
    token: "", username: "", media: [], directories: [], manifestSha: null,
    galleryItems: [], filter: GALLERY_DIR, busy: false,
    arranging: false, originalOrder: [], draggedName: "", status: "", statusType: "",
  };

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  const extOf = (name) => String(name).split(".").pop().toLowerCase();
  const isMedia = (name) => MEDIA_EXTENSIONS.has(extOf(name));
  const mediaType = (name) => VIDEO_EXTENSIONS.has(extOf(name)) ? "video" : "image";
  const prettyName = (name) => name.split("/").pop().replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
  const apiPath = (path) => path.split("/").map(encodeURIComponent).join("/");
  const acceptForExtension = (extension) => `.${extension}`;
  const isGalleryFile = (path) => path.startsWith(`${GALLERY_DIR}/`) && path !== MANIFEST && !path.slice(`${GALLERY_DIR}/`.length).includes("/");
  const isGalleryFolder = (path) => path === GALLERY_DIR || path.startsWith(`${GALLERY_DIR}/`);
  const rawUrl = (path, sha) => `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BRANCH}/${apiPath(path)}?v=${encodeURIComponent(sha || "latest")}`;

  async function api(path, options = {}) {
    const url = path.startsWith("https://") ? path : `${API_ROOT}${path}`;
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${state.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
    const result = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.message || `GitHub API request failed (${response.status})`);
    return result;
  }

  function decodeBase64Utf8(value) {
    const binary = atob(value.replace(/\s/g, ""));
    return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
  }

  function encodeBase64Utf8(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return btoa(binary);
  }

  async function fileToBase64(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return btoa(binary);
  }

  async function loadGalleryManifest() {
    try {
      const file = await api(`/contents/${apiPath(MANIFEST)}?ref=${encodeURIComponent(BRANCH)}`);
      state.manifestSha = file.sha;
      const data = JSON.parse(decodeBase64Utf8(file.content || ""));
      state.galleryItems = Array.isArray(data.items) ? data.items : [];
    } catch (error) {
      if (/Not Found/i.test(error.message)) { state.manifestSha = null; state.galleryItems = []; return; }
      throw error;
    }
  }

  async function loadMedia() {
    const tree = await api(`/git/trees/${encodeURIComponent(BRANCH)}?recursive=1`);
    if (!Array.isArray(tree.tree)) throw new Error("The assets folder could not be read.");
    const files = tree.tree.filter((item) => item.type === "blob" && item.path.startsWith(`${ASSETS_DIR}/`) && isMedia(item.path));
    const dirs = new Set([ASSETS_DIR]);
    files.forEach(({ path }) => {
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join("/"));
    });
    await loadGalleryManifest();
    const galleryByName = new Map(state.galleryItems.map((item) => [item.name, item]));
    const galleryPaths = files.filter((file) => isGalleryFile(file.path));
    const galleryOrder = state.galleryItems.map((item) => `${GALLERY_DIR}/${item.name}`).filter((path) => galleryPaths.some((file) => file.path === path));
    const galleryIncluded = new Set(galleryOrder);
    const restGallery = galleryPaths.map((file) => file.path).filter((path) => !galleryIncluded.has(path)).sort((a, b) => a.localeCompare(b));
    const orderedPaths = [...galleryOrder, ...restGallery, ...files.filter((file) => !isGalleryFile(file.path)).map((file) => file.path).sort((a, b) => a.localeCompare(b))];
    const byPath = new Map(files.map((file) => [file.path, file]));
    state.media = orderedPaths.map((path) => {
      const file = byPath.get(path);
      const name = path.slice(`${GALLERY_DIR}/`.length);
      const record = isGalleryFile(path) ? galleryByName.get(name) || {} : {};
      return { path, name: path.split("/").pop(), sha: file.sha, size: file.size || 0, type: mediaType(path), description: record.description || prettyName(path), preview: rawUrl(path, file.sha) };
    });
    state.directories = [...dirs].filter((dir) => dir !== ASSETS_DIR).sort((a, b) => a.localeCompare(b));
    if (!state.directories.includes(state.filter)) state.filter = state.directories.includes(GALLERY_DIR) ? GALLERY_DIR : state.directories[0];
  }

  async function saveGalleryManifest(message) {
    const items = state.media.filter((item) => isGalleryFile(item.path)).map((item) => ({ name: item.name, description: item.description || prettyName(item.name), type: item.type }));
    const payload = { message, content: encodeBase64Utf8(JSON.stringify({ items }, null, 2)), branch: BRANCH };
    if (state.manifestSha) payload.sha = state.manifestSha;
    const updated = await api(`/contents/${apiPath(MANIFEST)}`, { method: "PUT", body: JSON.stringify(payload) });
    state.manifestSha = updated.content?.sha || null;
    state.galleryItems = items;
  }

  function explainError(error) {
    if (error instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(error?.message || "")) return "The browser could not reach api.github.com. Check the network, firewall, or browser extension and retry.";
    return error?.message || "Unknown error";
  }

  function status(message, type = "") {
    state.status = message;
    state.statusType = type;
    const target = document.querySelector(".status");
    if (target) { target.textContent = message; target.className = `status ${type}`; }
    document.querySelectorAll("[data-action], #upload-file, [data-replace-file], #folder-filter").forEach((control) => { control.disabled = state.busy; });
  }

  function visibleMedia() {
    return state.media.filter((item) => state.filter === GALLERY_DIR ? isGalleryFile(item.path) : item.path.startsWith(`${state.filter}/`));
  }

  function cardTemplate(item, index) {
    const media = item.type === "video"
      ? `<video src="${escapeHtml(item.preview)}" controls preload="metadata"></video>`
      : `<img src="${escapeHtml(item.preview)}" alt="${escapeHtml(item.description)}" loading="lazy" />`;
    const gallery = isGalleryFile(item.path);
    const actions = state.arranging ? "" : `<button class="button" data-action="replace">Replace</button>
      <input class="replace-input" type="file" data-replace-file accept="${acceptForExtension(extOf(item.path))}" />
      ${item.path.startsWith(`${GALLERY_DIR}/`) ? `<button class="button danger" data-action="delete">Delete</button>` : ""}`;
    return `<article class="media-card${state.arranging ? " arrange-card" : ""}" data-name="${escapeHtml(item.path)}" draggable="${state.arranging ? "true" : "false"}">
      <div class="preview">${media}</div>
      <div class="file-meta"><span class="file-name" title="${escapeHtml(item.path)}">${escapeHtml(item.path)}</span><span class="type-chip">${escapeHtml(extOf(item.path))}</span></div>
      <div class="card-body">${state.arranging
        ? `<p class="order-hint"><span aria-hidden="true">⠿</span> Drag to reorder · ${index + 1}</p>`
        : `${gallery ? `<label for="desc-${escapeHtml(item.path)}">Gallery description</label><input type="text" id="desc-${escapeHtml(item.path)}" data-description data-path="${escapeHtml(item.path)}" value="${escapeHtml(item.description)}" maxlength="180" /><button class="button primary" data-action="save-description">Save description</button>` : `<p class="asset-location">${escapeHtml(item.type)} · ${Math.max(1, Math.round((item.size || 0) / 1024))} KB</p>`}
          <div class="card-actions">${actions}</div>`}</div>
    </article>`;
  }

  function renderLogin() {
    root.innerHTML = `<section class="panel login-panel"><p class="eyebrow">Site management</p><h1>Assets admin</h1>
      <p class="intro">Manage image and video files throughout the website’s <code>assets/</code> folder.</p>
      <form id="login-form"><label class="field-label" for="pat">GitHub personal access token</label>
        <input id="pat" name="pat" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…" required />
        <p class="hint">Use a fine-grained token for <strong>oceancarcare/website</strong> with Contents read and write access. The token stays in this browser session and is never saved in the repository.</p>
        <div class="actions"><button class="button primary" type="submit" ${state.busy ? "disabled" : ""}>${state.busy ? "Connecting…" : "Connect to GitHub"}</button></div>
      </form><p class="status ${escapeHtml(state.statusType)}">${escapeHtml(state.status)}</p></section>`;
    document.getElementById("login-form").addEventListener("submit", connect);
  }

  function renderDashboard() {
    const visible = visibleMedia();
    const folderOptions = state.directories.map((dir) => `<option value="${escapeHtml(dir)}" ${state.filter === dir ? "selected" : ""}>${escapeHtml(dir)}</option>`).join("");
    root.innerHTML = `<section class="toolbar"><div><p class="eyebrow">Ocean Car Care · ${escapeHtml(state.username)}</p><h1>Website assets</h1>
      <p>Manage the images and videos in the selected folder.</p></div>
      <div class="actions">${state.arranging
        ? `<button class="button primary" data-action="done-arrange">Done</button><button class="button" data-action="cancel-arrange">Cancel</button>`
        : `<button class="button" data-action="refresh">Refresh</button>${state.filter === GALLERY_DIR ? `<button class="button" data-action="rearrange" ${visible.length < 2 ? "disabled" : ""}>Rearrange Gallery</button>` : ""}<button class="button" data-action="logout">Log out</button>`}</div></section>
      <p class="status ${escapeHtml(state.statusType)}">${escapeHtml(state.status)}</p>
      <section class="asset-controls"><label>Browse folder<select id="folder-filter" ${state.busy || state.arranging ? "disabled" : ""}>${folderOptions}</select></label></section>
      ${isGalleryFolder(state.filter) ? `<section class="upload-panel"><div class="upload-copy"><strong>Add an image or video</strong><span>Supported: AVIF, BMP, GIF, HEIC, HEIF, JPG, PNG, SVG, TIF, TIFF, WEBP, MOV, MP4, M4V, WEBM. Max 20 MB per browser upload.</span>
        <span class="loading-note">Larger files can take longer to upload and may also increase page loading time for visitors.</span></div>
        <label class="button primary file-picker">Choose file<input id="upload-file" type="file" accept=".avif,.bmp,.gif,.heic,.heif,.jpeg,.jpg,.png,.svg,.tif,.tiff,.webp,.mov,.mp4,.m4v,.webm" ${state.busy || state.arranging ? "disabled" : ""} /></label></section>` : `<p class="folder-note">Only replacing existing images or videos is available in this folder. Choose a file with the same extension.</p>`}
      ${state.filter === GALLERY_DIR ? `<p class="result-count">Replacing a file requires the same extension; for example, WEBM can only be replaced with WEBM.</p>` : ""}
      <section class="media-grid">${visible.length ? visible.map(cardTemplate).join("") : `<div class="empty">No supported images or videos found in this view.</div>`}</section>
      <section class="help"><h2>Asset management</h2><p>Replacements and Gallery uploads or deletions create GitHub commits. Changes to supported files are synced to their matching Cloudinary folders by GitHub Actions. Gallery descriptions and order are managed only for files in <code>${GALLERY_DIR}/</code>.</p></section>`;
    root.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", onAction));
    root.querySelectorAll("[data-replace-file]").forEach((input) => input.addEventListener("change", onReplaceFile));
    root.querySelectorAll('.media-card[draggable="true"]').forEach((card) => {
      card.addEventListener("dragstart", onMediaDragStart); card.addEventListener("dragover", onMediaDragOver);
      card.addEventListener("dragleave", onMediaDragLeave); card.addEventListener("drop", onMediaDrop); card.addEventListener("dragend", onMediaDragEnd);
    });
    document.getElementById("folder-filter").addEventListener("change", (event) => { state.filter = event.target.value; render(); });
    document.getElementById("upload-file")?.addEventListener("change", onUploadFile);
    root.querySelectorAll("[data-description]").forEach((input) => input.addEventListener("change", onDescriptionChange));
  }

  function onDescriptionChange(event) { const item = state.media.find((entry) => entry.path === event.target.dataset.path); if (item) item.description = event.target.value.trim() || prettyName(item.path); }
  function render() { if (!state.token) renderLogin(); else renderDashboard(); }

  function onMediaDragStart(event) {
    if (!state.arranging) return;
    state.draggedName = event.currentTarget.dataset.name; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", state.draggedName); event.currentTarget.classList.add("is-dragging");
  }
  function onMediaDragOver(event) { if (!state.arranging || !state.draggedName) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; event.currentTarget.classList.add("drop-target"); }
  function onMediaDragLeave(event) { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove("drop-target"); }
  function onMediaDrop(event) {
    event.preventDefault();
    const target = event.currentTarget; target.classList.remove("drop-target");
    const source = state.draggedName || event.dataTransfer.getData("text/plain");
    const visible = visibleMedia(); const sourceIndex = visible.findIndex((item) => item.path === source); const targetIndex = visible.findIndex((item) => item.path === target.dataset.name);
    if (!state.arranging || sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    const bounds = target.getBoundingClientRect(); let insertIndex = targetIndex + (event.clientY >= bounds.top + bounds.height / 2 ? 1 : 0); if (sourceIndex < insertIndex) insertIndex -= 1;
    const reordered = [...visible]; const [dragged] = reordered.splice(sourceIndex, 1); reordered.splice(insertIndex, 0, dragged);
    const other = state.media.filter((item) => !isGalleryFile(item.path)); state.media = [...reordered, ...other]; state.status = "Gallery order changed. Select Done to save."; state.statusType = ""; render();
  }
  function onMediaDragEnd(event) { state.draggedName = ""; event.currentTarget.classList.remove("is-dragging", "drop-target"); root.querySelectorAll(".media-card").forEach((card) => card.classList.remove("drop-target", "is-dragging")); }

  async function connect(event) {
    event.preventDefault(); state.token = document.getElementById("pat").value.trim(); if (!state.token) return;
    state.busy = true; render();
    try { const user = await api("https://api.github.com/user"); state.username = user.login; await loadMedia(); state.status = `Connected as ${user.login}.`; state.statusType = "good"; }
    catch (error) { state.token = ""; state.username = ""; state.status = `Could not connect: ${explainError(error)} Check the token’s repository Contents read/write access.`; state.statusType = ""; }
    finally { state.busy = false; render(); }
  }

  async function onAction(event) {
    if (state.busy) return;
    const action = event.currentTarget.dataset.action; const card = event.currentTarget.closest(".media-card");
    if (action === "logout") { Object.assign(state, { token: "", username: "", media: [], manifestSha: null, galleryItems: [], arranging: false, originalOrder: [], status: "", statusType: "" }); render(); return; }
    if (action === "refresh") { state.busy = true; status("Refreshing asset list from GitHub…"); try { await loadMedia(); status("Asset list refreshed.", "good"); } catch (error) { status(`Refresh failed: ${explainError(error)}`); } finally { state.busy = false; render(); } return; }
    if (action === "rearrange") { state.originalOrder = [...state.media]; state.arranging = true; state.filter = GALLERY_DIR; render(); return; }
    if (action === "cancel-arrange") { state.media = state.originalOrder; state.arranging = false; state.originalOrder = []; state.status = "Rearrangement cancelled."; render(); return; }
    if (action === "done-arrange") {
      const originalGalleryOrder = state.originalOrder.filter((item) => isGalleryFile(item.path)).map((item) => item.path);
      if (state.media.filter((item) => isGalleryFile(item.path)).some((item, index) => item.path !== originalGalleryOrder[index])) {
        state.busy = true; status("Saving Gallery order…"); try { await saveGalleryManifest("Rearrange Gallery media"); status("Gallery order saved.", "good"); } catch (error) { status(`Could not save Gallery order: ${explainError(error)}`); }
      } else status("No order changes to save.", "good");
      state.arranging = false; state.originalOrder = []; state.busy = false; render(); return;
    }
    if (!card) return;
    const path = card.dataset.name; const item = state.media.find((entry) => entry.path === path); if (!item) return;
    if (action === "delete" && !path.startsWith(`${GALLERY_DIR}/`)) { status("Deletion is available only in Gallery folders."); return; }
    if (action === "replace") { card.querySelector("[data-replace-file]").click(); return; }
    if (action === "save-description") {
      state.busy = true; status("Saving Gallery description…"); try { await saveGalleryManifest(`Update Gallery description for ${item.name}`); status("Gallery description saved.", "good"); } catch (error) { status(`Could not save description: ${explainError(error)}`); }
      finally { state.busy = false; render(); } return;
    }
    if (action === "delete") {
      if (!window.confirm(`Delete ${path} from the repository${isGalleryFile(path) ? " and public Gallery" : ""}?`)) return;
      state.busy = true; status(`Deleting ${path} from GitHub…`);
      try {
        await api(`/contents/${apiPath(path)}`, { method: "DELETE", body: JSON.stringify({ message: `Delete asset ${path}`, sha: item.sha, branch: BRANCH }) });
        if (isGalleryFile(path)) { state.media = state.media.filter((entry) => entry.path !== path); await saveGalleryManifest(`Remove ${item.name} from Gallery manifest`); }
        status("Asset deleted. Cloudinary sync will remove the matching remote file.", "good");
      } catch (error) { status(`Delete failed: ${explainError(error)}. Refresh to inspect the repository state.`); }
      finally { state.busy = false; try { await loadMedia(); } catch (_) {} render(); }
    }
  }

  function safeFilename(name) { return name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, ""); }

  async function onUploadFile(event) {
    if (state.busy) return;
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (!file) return;
    if (!isMedia(file.name)) { status("Choose a supported image or video format."); return; }
    if (file.size > MAX_UPLOAD_BYTES) { status("Files must be 20 MB or smaller for browser upload."); return; }
    if (!isGalleryFolder(state.filter)) { status("Uploads are available only in Gallery folders."); return; }
    const name = safeFilename(file.name); const path = `${state.filter}/${name}`;
    if (!name || name.toLowerCase() === "gallery.json") { status("That filename cannot be used."); return; }
    if (state.media.some((item) => item.path.toLowerCase() === path.toLowerCase())) { status("A file with that name already exists in the selected folder. Choose a different name or replace the existing file."); return; }
    const description = isGalleryFile(path) ? window.prompt("Enter a description for this Gallery item:", prettyName(name)) : "";
    if (isGalleryFile(path) && (description === null || !description.trim())) { status("Gallery upload cancelled; a description is required."); return; }
    state.busy = true; status(`Uploading ${path} to GitHub…`);
    try {
      const updated = await api(`/contents/${apiPath(path)}`, { method: "PUT", body: JSON.stringify({ message: `Add asset ${path}`, content: await fileToBase64(file), branch: BRANCH }) });
      state.media.push({ path, name, sha: updated.content?.sha || "", type: mediaType(path), description: description?.trim() || prettyName(path), preview: rawUrl(path, updated.content?.sha) });
      if (isGalleryFile(path)) await saveGalleryManifest(`Add ${name} to Gallery manifest`);
      status("Asset uploaded. Cloudinary sync will copy it to the matching folder.", "good");
    } catch (error) { status(`Upload failed: ${explainError(error)}. Refresh to inspect repository contents.`); }
    finally { state.busy = false; try { await loadMedia(); } catch (_) {} render(); }
  }

  async function onReplaceFile(event) {
    if (state.busy) return;
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (!file) return;
    const path = event.currentTarget.closest(".media-card")?.dataset.name; const item = state.media.find((entry) => entry.path === path); if (!item) return;
    if (extOf(file.name) !== extOf(item.path)) { status(`This asset is .${extOf(item.path)}. Choose a replacement with the same .${extOf(item.path)} extension.`); return; }
    if (file.size > MAX_UPLOAD_BYTES) { status("Files must be 20 MB or smaller for browser upload."); return; }
    state.busy = true; status(`Replacing ${path} on GitHub…`);
    try { const updated = await api(`/contents/${apiPath(path)}`, { method: "PUT", body: JSON.stringify({ message: `Replace asset ${path}`, content: await fileToBase64(file), sha: item.sha, branch: BRANCH }) }); item.sha = updated.content?.sha || item.sha; status("Asset replaced. Cloudinary sync will update the matching remote file.", "good"); }
    catch (error) { status(`Replace failed: ${explainError(error)}`); }
    finally { state.busy = false; try { await loadMedia(); } catch (_) {} render(); }
  }

  render();
})();
