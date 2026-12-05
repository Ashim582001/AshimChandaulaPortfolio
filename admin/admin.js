const loginView = document.querySelector("#login-view");
const dashboard = document.querySelector("#dashboard");
const notice = document.querySelector("#global-notice");
const dialog = document.querySelector("#project-dialog");
const projectForm = document.querySelector("#project-form");
let content = null;
let csrfToken = "";
let sourceCommit = "";
const pendingFiles = new Map();

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const make = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};
const getPath = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);
const setPath = (object, path, value) => {
  const keys = path.split(".");
  const last = keys.pop();
  const parent = keys.reduce((current, key) => current[key], object);
  parent[last] = value;
};
const id = (prefix) => `${prefix}-${crypto.randomUUID()}`;

function announce(message, isError = false) {
  notice.hidden = false;
  notice.className = `notice${isError ? " notice-error" : ""}`;
  notice.textContent = message;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showLoginError() {
  const reason = new URLSearchParams(location.search).get("error");
  const messages = {
    unauthorized: "This GitHub account is not authorized to manage this portfolio.",
    oauth_state: "The sign-in request expired or could not be verified. Please try again.",
    oauth_failed: "GitHub sign-in did not complete. Please try again.",
  };
  if (messages[reason]) {
    const element = $("#login-error");
    element.textContent = messages[reason];
    element.hidden = false;
  }
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const multipart = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (options.body && !(options.body instanceof Blob) && !multipart) headers.set("content-type", "application/json");
  if (options.method === "POST") headers.set("x-csrf-token", csrfToken);
  const response = await fetch(path, { ...options, headers, credentials: "same-origin", cache: "no-store" });
  const result = await response.json().catch(() => ({}));
  if (path === "/api/admin/content") sourceCommit = response.headers.get("x-portfolio-source-commit") || "";
  if (!response.ok) {
    const error = new Error(result.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function field(config, value, className = "") {
  const wrapper = make("div", `field${config.full ? " full" : ""} ${className}`.trim());
  const label = make("label", "", config.label);
  const control = config.type === "textarea" ? make("textarea") : config.type === "select" ? make("select") : make("input");
  if (config.type !== "textarea" && config.type !== "select") control.type = config.type || "text";
  if (config.type === "select") {
    config.options.forEach(([optionValue, optionLabel]) => {
      const option = make("option", "", optionLabel);
      option.value = optionValue;
      control.append(option);
    });
  }
  if (config.type === "checkbox") {
    wrapper.classList.add("checkbox-field");
    control.checked = Boolean(value);
    label.append(control, document.createTextNode(` ${config.label}`));
    wrapper.append(label);
  } else {
    if (config.type !== "file") control.value = value ?? "";
    if (config.placeholder) control.placeholder = config.placeholder;
    if (config.type === "file") control.accept = config.accept || "image/jpeg,image/png,image/webp";
    label.htmlFor = `field-${crypto.randomUUID()}`;
    control.id = label.htmlFor;
    wrapper.append(label, control);
  }
  if (config.type === "file") {
    const hint = make("small", "status-note", "Files are checked before upload and included in the next publish.");
    wrapper.append(hint);
  } else if (config.hint) wrapper.append(make("small", "status-note", config.hint));
  wrapper.dataset.path = config.path || "";
  wrapper.dataset.fieldType = config.type || "text";
  return wrapper;
}

function readField(wrapper) {
  const input = $("input,textarea,select", wrapper);
  const type = wrapper.dataset.fieldType;
  if (type === "checkbox") return input.checked;
  if (type === "number") return Number(input.value || 0);
  if (type === "file") return input.files?.[0] || null;
  return input.value.trim();
}

function bindFilePreview(wrapper, kind, key) {
  const input = $("input[type=file]", wrapper);
  if (!input) return;
  input.addEventListener("change", () => {
    const files = [...(input.files || [])];
    if (!files.length) return;
    const allowed = kind === "resume" ? ["application/pdf"] : ["image/jpeg", "image/png", "image/webp"];
    if (files.some((file) => !allowed.includes(file.type) || file.size > 8 * 1024 * 1024)) {
      input.value = "";
      announce(kind === "resume" ? "Choose a PDF under 8 MB." : "Choose a JPG, PNG, or WebP image under 8 MB.", true);
      return;
    }
    const file = files[0];
    pendingFiles.set(key, input.multiple ? files : file);
    let preview = $(".image-preview", wrapper);
    if (!preview) { preview = make("div", "image-preview"); wrapper.append(preview); }
    preview.replaceChildren();
    if (kind !== "resume") {
      files.forEach((selected) => {
        const image = make("img");
        image.src = URL.createObjectURL(selected);
        image.alt = `Selected preview: ${selected.name}`;
        preview.append(image);
      });
    } else preview.append(make("span", "status-note", `${file.name} · ${(file.size / 1024).toFixed(0)} KB`));
  });
}

function buildEditorCard(title, eyebrow, configs) {
  const card = make("article", "editor-card");
  card.append(make("span", "eyebrow", eyebrow), make("h3", "", title));
  const form = make("form", "form-grid");
  configs.forEach((config) => {
    const element = field(config, getPath(content, config.path));
    form.append(element);
    if (config.type === "file") bindFilePreview(element, config.fileKind || "image", config.fileKey);
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    configs.forEach((config, index) => {
      if (config.type === "file") return;
      setPath(content, config.path, readField(form.children[index]));
    });
    announce(`${title} updated in this tab. Download the JSON draft to keep a copy.`);
  });
  const save = make("button", "button button-quiet", "Apply changes");
  save.type = "submit";
  form.append(save);
  card.append(form);
  return card;
}

function renderScalarEditors() {
  const profile = $("#profile-editor");
  profile.replaceChildren(
    buildEditorCard("Hero content", "HERO", [
      { path: "meta.title", label: "Browser title" },
      { path: "meta.description", label: "SEO description", type: "textarea", full: true },
      { path: "brand.homeLabel", label: "Home link label" },
      { path: "brand.name", label: "Brand name" },
      { path: "brand.accent", label: "Brand accent text" },
      { path: "hero.eyebrow", label: "Eyebrow" },
      { path: "hero.title", label: "Main heading" },
      { path: "hero.subtitle", label: "Subtitle", full: true },
      { path: "hero.primaryAction.label", label: "Primary button" },
      { path: "hero.primaryAction.href", label: "Primary destination" },
      { path: "hero.secondaryAction.label", label: "Secondary button" },
      { path: "hero.secondaryAction.href", label: "Secondary destination" },
    ]),
    buildEditorCard("Profile & biography", "ABOUT", [
      { path: "about.eyebrow", label: "Section eyebrow" },
      { path: "about.title", label: "Section heading", full: true },
      { path: "about.lead.prefix", label: "Introduction before name" },
      { path: "about.profileImage", label: "Profile image path" },
      { path: "about.profileImageAlt", label: "Profile image description" },
      { path: "about.badgeTitle", label: "Profile badge title" },
      { path: "about.badgeSubtitle", label: "Profile badge subtitle" },
      { path: "about.lead.name", label: "Name in introduction" },
      { path: "about.lead.suffix", label: "Introduction", type: "textarea", full: true },
      { path: "about.profileImage", label: "Select replacement photo", type: "file", fileKind: "image", fileKey: "profile" },
    ]),
  );
  const contentCopy = $("#site-copy-editor");
  contentCopy.replaceChildren(
    buildEditorCard("Showcase section", "PROJECT GALLERY", [
      { path: "showcase.eyebrow", label: "Section eyebrow" },
      { path: "showcase.title", label: "Heading" },
      { path: "showcase.description", label: "Description", type: "textarea", full: true },
    ]),
    buildEditorCard("Testimonials section", "CLIENT FEEDBACK", [
      { path: "testimonials.eyebrow", label: "Section eyebrow" },
      { path: "testimonials.title", label: "Heading" },
      { path: "testimonials.description", label: "Description", type: "textarea", full: true },
    ]),
    buildEditorCard("FAQ section", "ANSWERS", [
      { path: "faq.eyebrow", label: "Section eyebrow" },
      { path: "faq.title", label: "Heading" },
      { path: "faq.description", label: "Description", type: "textarea", full: true },
    ]),
    buildEditorCard("Services section", "WHAT I DO", [
      { path: "services.eyebrow", label: "Section eyebrow" },
      { path: "services.title", label: "Heading" },
      { path: "services.description", label: "Description", type: "textarea", full: true },
    ]),
  );
  $("#contact-editor").replaceChildren(buildEditorCard("Contact details", "CONTACT", [
    { path: "headerContact.label", label: "Header contact label" },
    { path: "headerContact.href", label: "Header contact destination" },
    { path: "contact.eyebrow", label: "Section eyebrow" },
    { path: "contact.title", label: "Heading" },
    { path: "contact.description", label: "Description", type: "textarea", full: true },
    { path: "contact.email", label: "Email" },
    { path: "contact.phone", label: "Phone" },
    { path: "contact.location", label: "Location" },
    { path: "contact.resume.path", label: "Resume file path" },
    { path: "contact.resume.label", label: "Resume link label" },
    { path: "contact.resume.path", label: "Select replacement PDF", type: "file", fileKind: "resume", accept: "application/pdf", fileKey: "resume" },
  ]));
  $("#footer-editor").replaceChildren(buildEditorCard("Footer details", "SITE FOOTER", [
    { path: "footer.brand", label: "Brand" },
    { path: "footer.tagline", label: "Tagline" },
    { path: "footer.backToTop", label: "Back to top label" },
    { path: "footer.copyright", label: "Copyright" },
  ]));
}

function moveItem(path, index, delta) {
  const items = path === "about-paragraphs" ? content.about.paragraphs : getPath(content, path);
  if (!Array.isArray(items)) return;
  const target = index + delta;
  if (target < 0 || target >= items.length) return;
  [items[index], items[target]] = [items[target], items[index]];
  if (path === "showcase.projects") items.forEach((project, order) => { project.order = order + 1; });
  renderCollections();
}

function renderCollection(container, path, fields, emptyText) {
  const items = getPath(content, path);
  container.replaceChildren();
  if (!items.length) { container.append(make("p", "empty-state", emptyText)); return; }
  items.forEach((item, index) => {
    const details = make("details", "entry-card");
    const summary = make("summary");
    const label = fields.summary ? getPath(item, fields.summary) : `Entry ${index + 1}`;
    const textBox = make("div");
    textBox.append(make("div", "entry-summary-title", label || `Entry ${index + 1}`));
    textBox.append(make("div", "entry-summary-sub", item.id));
    summary.append(textBox);
    const actions = make("span", "entry-actions");
    [["↑", -1, "Move up"], ["↓", 1, "Move down"]].forEach(([symbol, delta, name]) => {
      const button = make("button", "icon-button", symbol);
      button.type = "button"; button.title = name;
      button.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); moveItem(path, index, delta); });
      actions.append(button);
    });
    summary.append(actions);
    const form = make("form", "entry-form");
    const grid = make("div", "form-grid");
    fields.inputs.forEach((config) => {
      const wrapper = field(config, getPath(item, config.path));
      grid.append(wrapper);
    });
    form.append(grid);
    const footer = make("div", "entry-form-actions");
    const remove = make("button", "button button-quiet danger", "Delete");
    remove.type = "button";
    remove.addEventListener("click", () => {
      if (!window.confirm(`Delete “${label || "this entry"}”?`)) return;
      items.splice(index, 1);
      renderCollections();
    });
    const apply = make("button", "button button-primary", "Apply changes");
    apply.type = "submit";
    footer.append(remove, apply);
    form.append(footer);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      fields.inputs.forEach((config, fieldIndex) => setPath(item, config.path, readField(grid.children[fieldIndex])));
      renderCollections();
      announce("Entry updated in this tab. Download the JSON draft to keep a copy.");
    });
    details.append(summary, form);
    container.append(details);
  });
}

function renderOverview() {
  const projects = content.showcase.projects;
  $("#project-count").textContent = String(projects.length);
  $("#stat-projects").textContent = String(projects.length);
  $("#stat-published").textContent = String(projects.filter((project) => project.published).length);
  $("#stat-services").textContent = String(content.services.items.length);
  $("#stat-testimonials").textContent = String(content.testimonials.items.length);
  const list = $("#overview-projects");
  list.replaceChildren();
  projects.slice().sort((a, b) => a.order - b.order).slice(0, 5).forEach((project) => {
    const row = make("div", "overview-project");
    const img = make("img", "project-thumb"); img.src = project.coverImage.path; img.alt = "";
    const label = make("div"); label.append(make("div", "project-name", project.title || "Untitled project"), make("div", "project-meta", project.category || "Uncategorized"));
    const status = make("span", `status-pill${project.published ? "" : " draft"}`, project.published ? "Published" : "Draft");
    row.append(img, label, status); list.append(row);
  });
}

function renderProjects() {
  const list = $("#projects-list");
  list.replaceChildren();
  const projects = content.showcase.projects.slice().sort((a, b) => a.order - b.order);
  projects.forEach((project) => {
    const row = make("article", "entry-card project-row");
    const summary = make("div", "project-row-summary");
    const image = make("img", "project-thumb"); image.src = project.coverImage.path; image.alt = "";
    const textBox = make("div"); textBox.append(make("div", "entry-summary-title", project.title || "Untitled project"), make("div", "entry-summary-sub", `${project.category || "Uncategorized"} · ${project.published ? "Published" : "Draft"}${project.featured ? " · Featured" : ""}`));
    const controls = make("div", "entry-actions");
    const edit = make("button", "button button-quiet", "Edit"); edit.type = "button"; edit.addEventListener("click", () => openProject(project));
    const up = make("button", "icon-button", "↑"); up.type = "button"; up.title = "Move up"; up.addEventListener("click", () => moveProject(project.id, -1));
    const down = make("button", "icon-button", "↓"); down.type = "button"; down.title = "Move down"; down.addEventListener("click", () => moveProject(project.id, 1));
    const remove = make("button", "icon-button danger", "×"); remove.type = "button"; remove.title = "Delete project";
    remove.addEventListener("click", () => {
      if (!window.confirm(`Delete “${project.title || "this project"}”?`)) return;
      content.showcase.projects = content.showcase.projects.filter((item) => item.id !== project.id);
      pendingFiles.delete(`project:${project.id}:cover`);
      pendingFiles.delete(`project:${project.id}:gallery`);
      renderCollections();
    });
    controls.append(up, down, edit, remove); summary.append(image, textBox, controls); row.append(summary); list.append(row);
  });
  if (!projects.length) list.append(make("div", "panel-card empty-state", "No projects yet. Add a project to build your showcase."));
}

function moveProject(projectId, delta) {
  const sorted = content.showcase.projects.slice().sort((a, b) => a.order - b.order);
  const index = sorted.findIndex((project) => project.id === projectId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= sorted.length) return;
  [sorted[index], sorted[target]] = [sorted[target], sorted[index]];
  sorted.forEach((project, order) => { project.order = order + 1; project.row = Math.min(3, Math.floor(order / Math.max(1, Math.ceil(sorted.length / 3))) + 1); });
  renderCollections();
}

const projectFields = [
  { key: "title", label: "Project title" },
  { key: "category", label: "Category" },
  { key: "shortDescription", label: "Short description", type: "textarea", full: true },
  { key: "description", label: "Full overview", type: "textarea", full: true },
  { key: "date", label: "Project date" },
  { key: "role", label: "Your role" },
  { key: "tools", label: "Tools (one per line)", type: "textarea" },
  { key: "technologies", label: "Technologies (one per line)", type: "textarea" },
  { key: "objective", label: "Objective & goals", type: "textarea", full: true },
  { key: "process", label: "Design process", type: "textarea", full: true },
  { key: "designSystem", label: "Design system", type: "textarea", full: true },
  { key: "coverPath", label: "Cover image path or URL", full: true },
  { key: "coverAlt", label: "Cover image description", full: true },
  { key: "coverFile", label: "Select cover image", type: "file", accept: "image/jpeg,image/png,image/webp", full: true },
  { key: "galleryPaths", label: "Gallery image paths (one per line)", type: "textarea", full: true },
  { key: "galleryFiles", label: "Select gallery images", type: "file-multiple", accept: "image/jpeg,image/png,image/webp", full: true },
  { key: "website", label: "Project URL" },
  { key: "behance", label: "Behance URL" },
  { key: "instagram", label: "Instagram URL" },
  { key: "row", label: "Gallery row", type: "select", options: [["1", "Row 1"], ["2", "Row 2"], ["3", "Row 3"]] },
  { key: "featured", label: "Featured project", type: "checkbox" },
  { key: "published", label: "Published (visible publicly)", type: "checkbox" },
];

function projectField(config, project) {
  const value = config.key === "coverPath" ? project.coverImage.path : config.key === "coverAlt" ? project.coverImage.alt : config.key === "galleryPaths" ? project.galleryImages.map((image) => image.path).join("\n") : ["website", "behance", "instagram"].includes(config.key) ? project.links[config.key] : ["tools", "technologies"].includes(config.key) ? project[config.key].join("\n") : project[config.key];
  const wrapper = field({ ...config, type: config.type === "file-multiple" ? "file" : config.type }, value);
  if (config.type === "file-multiple") $("input", wrapper).multiple = true;
  if (config.key === "coverFile") bindFilePreview(wrapper, "image", `project:${project.id}:cover`);
  if (config.key === "galleryFiles") bindFilePreview(wrapper, "image", `project:${project.id}:gallery`);
  return wrapper;
}

function openProject(project) {
  const isNew = !project;
  const draft = project || {
    id: id("project"), title: "", shortDescription: "", description: "", category: "",
    date: "", role: "", tools: [], technologies: [], objective: "", process: "", designSystem: "",
    coverImage: { path: "", alt: "", cardQuery: "", lightboxQuery: "" }, galleryImages: [],
    links: { website: "", behance: "", instagram: "" }, featured: false, published: false,
    order: content.showcase.projects.length + 1, row: 1,
  };
  $("#project-dialog-title").textContent = isNew ? "Add project" : "Edit project";
  const grid = $("#project-fields"); grid.replaceChildren();
  projectFields.forEach((config) => grid.append(projectField(config, draft)));
  const existingCover = pendingFiles.has(`project:${draft.id}:cover`);
  const existingGallery = pendingFiles.get(`project:${draft.id}:gallery`);
  if (existingCover || existingGallery?.length) grid.append(make("div", "status-note full", "New images are selected and will be included in the next publish."));
  projectForm.onsubmit = (event) => {
    event.preventDefault();
    const values = {};
    projectFields.forEach((config, index) => { values[config.key] = readField(grid.children[index]); });
    if (!values.title.trim()) { announce("A project title is required.", true); return; }
    draft.title = values.title; draft.category = values.category; draft.shortDescription = values.shortDescription; draft.description = values.description; draft.date = values.date; draft.role = values.role;
    draft.tools = values.tools.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    draft.technologies = values.technologies.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    draft.objective = values.objective; draft.process = values.process; draft.designSystem = values.designSystem;
    draft.coverImage = { ...draft.coverImage, path: values.coverPath, alt: values.coverAlt };
    const previousGallery = new Map(draft.galleryImages.map((image) => [image.path, image]));
    draft.galleryImages = values.galleryPaths.split(/\r?\n/).map((path) => path.trim()).filter(Boolean).map((path, index) => ({ ...(previousGallery.get(path) || {}), id: previousGallery.get(path)?.id || id("gallery"), path, alt: previousGallery.get(path)?.alt || `${draft.title} gallery image ${index + 1}` }));
    draft.links = { website: values.website, behance: values.behance, instagram: values.instagram };
    draft.row = Number(values.row); draft.featured = values.featured; draft.published = values.published;
    const cover = $("input", grid.children[projectFields.findIndex((field) => field.key === "coverFile")]).files?.[0];
    const galleryFiles = [...($("input", grid.children[projectFields.findIndex((field) => field.key === "galleryFiles")]).files || [])];
    if (cover && !pendingFiles.has(`project:${draft.id}:cover`)) pendingFiles.set(`project:${draft.id}:cover`, cover);
    if (galleryFiles.length && !pendingFiles.has(`project:${draft.id}:gallery`)) pendingFiles.set(`project:${draft.id}:gallery`, galleryFiles);
    if (isNew) content.showcase.projects.push(draft);
    content.showcase.projects.forEach((item, index) => { if (!item.order) item.order = index + 1; });
    dialog.close(); renderCollections(); announce("Project draft updated in this tab. Publish to save the changes and any selected images.");
  };
  dialog.showModal();
}

function addEntry(path) {
  const entry = id(path.split(".").at(-1).replace(/s$/, ""));
  const defaults = {
    "about-paragraphs": { id: entry, text: "" },
    "services.items": { id: entry, title: "", description: "", icon: "sparkle" },
    "testimonials.items": { id: entry, name: "", role: "", text: "", stars: 5, image: { path: "", query: "", alt: "" } },
    "faq.items": { id: entry, question: "", answer: "" },
    "contact.socials": { id: entry, key: "other", label: "Other", display: "", href: "" },
    navigation: { id: entry, label: "", href: "#about" },
  };
  const items = path === "about-paragraphs" ? content.about.paragraphs : getPath(content, path);
  if (!items || !defaults[path]) return;
  items.push(defaults[path]); renderCollections();
  const containerId = { "about-paragraphs": "about-paragraphs-list", "services.items": "services-list", "testimonials.items": "testimonials-list", "faq.items": "faqs-list", "contact.socials": "socials-list", navigation: "navigation-list" }[path];
  $(`#${containerId} details:last-of-type`)?.setAttribute("open", "");
}

function renderCollections() {
  renderCollection($("#about-paragraphs-list"), "about.paragraphs", { summary: "text", inputs: [{ path: "text", label: "Paragraph", type: "textarea", full: true }] }, "No biography paragraphs yet.");
  renderCollection($("#services-list"), "services.items", { summary: "title", inputs: [{ path: "title", label: "Service title" }, { path: "icon", label: "Icon style", type: "select", options: [["layers", "Layers"], ["target", "Target"], ["sparkle", "Sparkle"]] }, { path: "description", label: "Description", type: "textarea", full: true }] }, "No services yet.");
  renderCollection($("#testimonials-list"), "testimonials.items", { summary: "name", inputs: [{ path: "name", label: "Client name" }, { path: "role", label: "Client role" }, { path: "text", label: "Testimonial", type: "textarea", full: true }, { path: "stars", label: "Stars (0–5)", type: "number" }, { path: "image.path", label: "Avatar image URL" }] }, "No testimonials yet.");
  renderCollection($("#faqs-list"), "faq.items", { summary: "question", inputs: [{ path: "question", label: "Question", type: "textarea", full: true }, { path: "answer", label: "Answer", type: "textarea", full: true }] }, "No FAQs yet.");
  renderCollection($("#socials-list"), "contact.socials", { summary: "label", inputs: [{ path: "key", label: "Platform key" }, { path: "label", label: "Label" }, { path: "display", label: "Visible name" }, { path: "href", label: "Destination URL", type: "url", full: true }] }, "No social links yet.");
  renderProjects(); renderOverview();
}

function navigate(view) {
  $$(".view").forEach((element) => element.classList.toggle("active", element.id === `view-${view}`));
  $$(".side-link[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  const titles = { overview: "Overview", projects: "Projects", profile: "Hero & About", content: "Site content", contact: "Contact & links" };
  $("#page-title").textContent = titles[view] || "Overview";
  notice.hidden = true;
}

function bindNavigation() {
  $$(".side-link[data-view]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.view)));
  $$('[data-go]').forEach((button) => button.addEventListener("click", () => navigate(button.dataset.go)));
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-add]");
    if (button) addEntry(button.dataset.add);
  });
  $$("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => dialog.close()));
  $("#add-project").addEventListener("click", () => openProject(null));
  $("#export-button").addEventListener("click", exportDraft);
  $("#publish-button").addEventListener("click", publishDraft);
  $("#logout-button").addEventListener("click", logout);
}

function exportDraft() {
  const blob = new Blob([JSON.stringify(content, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = make("a"); link.href = url; link.download = "portfolio-content-draft.json"; link.click();
  URL.revokeObjectURL(url);
  announce("Draft JSON downloaded. Selected files remain in this tab and are not included in the JSON export.");
}

async function publishDraft() {
  const button = $("#publish-button");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    const form = new FormData();
    form.set("content", JSON.stringify(content));
    if (sourceCommit) form.set("baseCommit", sourceCommit);
    const manifest = [];
    let sequence = 0;
    const appendUpload = (file, target) => {
      const key = `upload-${++sequence}`;
      form.append(`file:${key}`, file, file.name);
      manifest.push({ key, target });
    };
    for (const [key, selection] of pendingFiles) {
      if (key === "profile") appendUpload(selection, "profile");
      else if (key === "resume") appendUpload(selection, "resume");
      else {
        const match = /^project:([a-z0-9][a-z0-9_-]{0,79}):(cover|gallery)$/.exec(key);
        if (!match) continue;
        const [, projectId, kind] = match;
        const files = Array.isArray(selection) ? selection : [selection];
        files.forEach((file) => appendUpload(file, `project-${kind}:${projectId}`));
      }
    }
    form.set("uploads", JSON.stringify(manifest));
    const result = await api("/api/admin/publish", { method: "POST", body: form });
    pendingFiles.clear();
    content = result.content;
    sourceCommit = result.commit.sha;
    renderScalarEditors(); renderCollections();
    const shortSha = result.commit.sha.slice(0, 7);
    notice.hidden = false;
    notice.className = "notice";
    notice.replaceChildren(document.createTextNode(`Published commit ${shortSha} to ${result.commit.branch}. `));
    const commitLink = make("a", "notice-link", "View commit");
    commitLink.href = result.commit.url;
    commitLink.target = "_blank";
    commitLink.rel = "noreferrer";
    notice.append(commitLink, document.createTextNode(` ${result.deployment.message}`));
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    announce(error.message || "Publish failed. Your draft and selected files are still available in this tab.", true);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

async function logout() {
  try { await api("/api/admin/logout", { method: "POST", body: "{}" }); }
  catch { /* The page will still return to the login view when the API is unavailable. */ }
  location.assign("/admin");
}

async function boot() {
  showLoginError();
  try {
    const session = await api("/api/admin/me");
    csrfToken = session.csrfToken;
    content = await api("/api/admin/content");
    if (content.schemaVersion !== 2) throw new Error("This content version is not supported by the dashboard.");
    $("#user-login").textContent = `@${session.user.login}`;
    loginView.hidden = true; dashboard.hidden = false;
    bindNavigation(); renderScalarEditors(); renderCollections(); navigate("overview");
  } catch (error) {
    if (error.status === 401) { loginView.hidden = false; dashboard.hidden = true; return; }
    loginView.hidden = false; dashboard.hidden = true;
    const target = $("#login-error"); target.hidden = false;
    target.textContent = error.message || "Admin service is temporarily unavailable.";
  }
}

boot();
