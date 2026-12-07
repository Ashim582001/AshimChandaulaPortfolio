const lightbox = document.querySelector("#lightbox");
let activeProject = null;
let activeImageIndex = 0;
let publishedProjects = [];
let activeGalleryDrag = null;
let suppressGalleryClick = false;
let revealObserver = null;

function text(selector, value) {
  const element = document.querySelector(selector);
  if (element && typeof value === "string") element.textContent = value;
}

function directText(selector, value) {
  const element = document.querySelector(selector);
  if (!element || typeof value !== "string") return;
  const node = [...element.childNodes].find((child) => child.nodeType === Node.TEXT_NODE);
  if (node) node.textContent = value;
}

function isContentValid(data) {
  return Boolean(data && data.schemaVersion === 2 && data.meta && data.hero && data.about && data.services &&
    Array.isArray(data.services.items) && data.showcase && Array.isArray(data.showcase.projects) &&
    data.testimonials && Array.isArray(data.testimonials.items) && data.faq && Array.isArray(data.faq.items) &&
    data.contact && Array.isArray(data.contact.socials) && data.footer);
}

function safeImageUrl(image, view = "card") {
  if (!image || typeof image.path !== "string") return "";
  const params = view === "lightbox" ? image.lightboxQuery : image.cardQuery;
  return image.path + (params || "");
}

function applyIdentityAndNavigation(data) {
  document.title = data.meta.title;
  document.querySelector('meta[name="description"]')?.setAttribute("content", data.meta.description);
  const brand = document.querySelector(".brand-name");
  if (brand) {
    brand.replaceChildren(document.createTextNode(`${data.brand.name} `));
    const accent = document.createElement("b"); accent.textContent = data.brand.accent; brand.append(accent);
  }
  document.querySelector(".brand")?.setAttribute("aria-label", data.brand.homeLabel);
  const nav = document.querySelector(".nav");
  if (nav) {
    nav.replaceChildren();
    data.navigation.forEach((item) => {
      const link = document.createElement("a"); link.href = item.href; link.textContent = item.label; nav.append(link);
      link.addEventListener("click", () => {
        nav.classList.remove("open");
        document.querySelector(".menu-button")?.setAttribute("aria-expanded", "false");
      });
    });
  }
  const contactLink = document.querySelector(".header-contact");
  if (contactLink) {
    contactLink.href = data.headerContact.href;
    directText(".header-contact", `${data.headerContact.label} `);
  }
  text(".hero-kicker span", data.hero.eyebrow);
  text(".hero-title", data.hero.title);
  text(".hero-sub", data.hero.subtitle);
  const primary = document.querySelector(".primary-button");
  if (primary) { primary.href = data.hero.primaryAction.href; directText(".primary-button", `${data.hero.primaryAction.label} `); }
  const secondary = document.querySelector(".secondary-button");
  if (secondary) { secondary.href = data.hero.secondaryAction.href; secondary.textContent = data.hero.secondaryAction.label; }
}

function renderAbout(data) {
  const section = document.querySelector("#about");
  directText("#about .eyebrow", data.about.eyebrow);
  text("#about .section-heading h2", data.about.title);
  const image = section?.querySelector(".profile-card img");
  if (image) { image.src = data.about.profileImage; image.alt = data.about.profileImageAlt; }
  text(".profile-badge strong", data.about.badgeTitle);
  text(".profile-badge span", data.about.badgeSubtitle);
  const copy = document.querySelector(".about-copy");
  if (!copy) return;
  const lead = document.createElement("p"); lead.className = "about-lead";
  lead.append(document.createTextNode(data.about.lead.prefix));
  const name = document.createElement("strong"); name.textContent = data.about.lead.name;
  lead.append(name, document.createTextNode(data.about.lead.suffix));
  const paragraphs = [lead, ...data.about.paragraphs.map((item) => {
    const paragraph = document.createElement("p"); paragraph.textContent = item.text; return paragraph;
  })];
  if (data.contact.resume.path) {
    const resume = document.createElement("a");
    resume.className = "secondary-button"; resume.href = data.contact.resume.path;
    resume.textContent = data.contact.resume.label; resume.setAttribute("download", ""); paragraphs.push(resume);
  }
  copy.replaceChildren(...paragraphs);
}

function renderServices(data) {
  const container = document.querySelector(".benefits");
  if (!container) return;
  const oldItems = [...container.querySelectorAll(".benefit")];
  const iconTemplates = oldItems.map((item) => item.querySelector(".benefit-icon")?.cloneNode(true));
  directText(".why .eyebrow", data.services.eyebrow);
  text(".why .section-heading h2", data.services.title);
  text(".why .section-heading > p", data.services.description);
  const items = data.services.items.map((service, index) => {
    const card = document.createElement("article"); card.className = "benefit reveal";
    const iconIndex = { layers: 0, target: 1, sparkle: 2 }[service.icon] ?? (index % 3);
    card.append(iconTemplates[iconIndex]?.cloneNode(true) || iconTemplates[0]?.cloneNode(true));
    const heading = document.createElement("h3"); heading.textContent = service.title;
    const description = document.createElement("p"); description.textContent = service.description;
    card.append(heading, description);
    return card;
  });
  container.replaceChildren(...items);
  items.forEach((item) => revealObserver?.observe(item));
}

function renderGallery(data) {
  directText("#showcase .eyebrow", data.showcase.eyebrow);
  text("#showcase .section-heading h2", data.showcase.title);
  text("#showcase .section-heading > p", data.showcase.description);
  const projects = data.showcase.projects.filter((item) => item.published).slice().sort((a, b) => a.order - b.order);
  publishedProjects = projects;
  data.showcase.tracks.forEach((trackInfo) => {
    const track = document.getElementById(trackInfo.id);
    if (!track) return;
    track.replaceChildren();
    const row = projects.filter((project) => project.row === trackInfo.row);
    for (let cycle = 0; cycle < 3; cycle += 1) {
      row.forEach((project) => {
        const card = document.createElement("button"); card.type = "button"; card.className = "gallery-card";
        card.setAttribute("aria-label", `View project: ${project.title}`);
        const image = document.createElement("img"); image.src = safeImageUrl(project.coverImage); image.alt = project.coverImage.alt || project.title; image.loading = "lazy"; image.draggable = false;
        const caption = document.createElement("span"); caption.className = "gallery-caption";
        const title = document.createElement("span"); title.textContent = project.title;
        const category = document.createElement("small"); category.textContent = project.category;
        caption.append(title, category); card.append(image, caption);
        card.addEventListener("click", () => openProject(project)); track.append(card);
      });
    }
  });
}

function renderTestimonials(data) {
  directText("#testimonials .eyebrow", data.testimonials.eyebrow);
  text("#testimonials .section-heading h2", data.testimonials.title);
  text("#testimonials .section-heading > p", data.testimonials.description);
  const tracks = ["#testimonials-one", "#testimonials-two", "#testimonials-three"].map((selector) => document.querySelector(selector));
  tracks.forEach((track) => track?.replaceChildren());
  tracks.forEach((track, column) => {
    if (!track) return;
    for (let cycle = 0; cycle < 3; cycle += 1) data.testimonials.items.forEach((review, index) => {
      if ((index + cycle) % 3 !== column) return;
      const card = document.createElement("article"); card.className = "testimonial-card";
      const stars = document.createElement("p"); stars.className = "stars"; stars.textContent = "★".repeat(Math.max(0, Math.min(5, review.stars)));
      const quote = document.createElement("p"); quote.className = "testimonial-copy"; quote.textContent = review.text;
      const person = document.createElement("div"); person.className = "testimonial-person";
      const image = document.createElement("img"); image.src = (review.image?.path || "") + (review.image?.query || ""); image.alt = review.image?.alt || ""; image.loading = "lazy";
      const details = document.createElement("div"); const name = document.createElement("strong"); name.textContent = review.name;
      const role = document.createElement("span"); role.textContent = review.role; details.append(name, role); person.append(image, details);
      card.append(stars, quote, person); track.append(card);
    });
  });
}

function renderFaqs(data) {
  directText("#faq .eyebrow", data.faq.eyebrow);
  text("#faq .section-heading h2", data.faq.title);
  text("#faq .section-heading > p", data.faq.description);
  const list = document.querySelector("#faq-list");
  if (!list) return;
  list.replaceChildren();
  data.faq.items.forEach((faq) => {
    const item = document.createElement("article"); item.className = "faq-item";
    const button = document.createElement("button"); button.className = "faq-question"; button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-controls", `faq-answer-${faq.id}`);
    const question = document.createElement("span"); question.textContent = faq.question;
    const indicator = document.createElement("i"); indicator.textContent = "+"; indicator.setAttribute("aria-hidden", "true"); button.append(question, indicator);
    const answer = document.createElement("div"); answer.className = "faq-answer"; answer.id = `faq-answer-${faq.id}`;
    const inner = document.createElement("div"); const paragraph = document.createElement("p"); paragraph.textContent = faq.answer; inner.append(paragraph); answer.append(inner);
    button.addEventListener("click", () => {
      const opening = !item.classList.contains("open");
      list.querySelectorAll(".faq-item").forEach((row) => { row.classList.remove("open"); row.querySelector("button")?.setAttribute("aria-expanded", "false"); });
      if (opening) { item.classList.add("open"); button.setAttribute("aria-expanded", "true"); }
    });
    item.append(button, answer); list.append(item);
  });
}

function iconForSocial(social, templates) {
  const original = templates.get(social.key);
  if (original) return original.cloneNode(true);
  const icon = document.createElement("span"); icon.className = "social-icon"; icon.textContent = social.label.slice(0, 2).toUpperCase(); return icon;
}

function renderContact(data) {
  directText("#contact .eyebrow", data.contact.eyebrow);
  text("#contact .section-heading h2", data.contact.title);
  text("#contact .section-heading > p", data.contact.description);
  const grid = document.querySelector(".social-grid");
  if (!grid) return;
  const icons = new Map([...grid.querySelectorAll(".social-card")].map((card) => [card.classList[1], card.querySelector(".social-icon")?.cloneNode(true)]));
  grid.replaceChildren();
  const entries = data.contact.socials.slice();
  const email = entries.find((item) => item.key === "email");
  if (email && data.contact.email) { email.display = data.contact.email; email.href = `mailto:${data.contact.email}`; }
  if (data.contact.phone) entries.push({ id: "contact-phone", key: "phone", label: "Phone", display: data.contact.phone, href: `tel:${data.contact.phone.replace(/[^+\d]/g, "")}` });
  if (data.contact.location) entries.push({ id: "contact-location", key: "location", label: "Location", display: data.contact.location, href: "" });
  entries.forEach((social) => {
    const card = document.createElement(social.href ? "a" : "div"); card.className = `social-card ${social.key}`;
    if (social.href) { card.href = social.href; if (social.href.startsWith("https:")) { card.target = "_blank"; card.rel = "noreferrer"; } }
    card.append(iconForSocial(social, icons));
    const copy = document.createElement("span"); const label = document.createElement("small"); label.textContent = social.label;
    const value = document.createElement("strong"); value.textContent = social.display; copy.append(label, value); card.append(copy);
    const arrow = document.createElement("b"); arrow.textContent = "↗"; card.append(arrow); grid.append(card);
  });
}

function renderFooter(data) {
  text(".footer-brand strong", data.footer.brand);
  text(".footer-card > p", data.footer.tagline);
  text(".back-top", data.footer.backToTop);
  text(".footer-card > small", data.footer.copyright);
}

function projectImages(project) {
  if (!project) return [];
  return [project.coverImage, ...(project.galleryImages || [])].filter((image) => image?.path);
}

function paintLightboxImage() {
  if (!activeProject || !lightbox) return;
  const images = projectImages(activeProject);
  const current = images[activeImageIndex] || activeProject.coverImage;
  const image = lightbox.querySelector("figure img");
  image.src = safeImageUrl(current, "lightbox"); image.alt = current.alt || activeProject.title;
  const caption = lightbox.querySelector("figcaption"); caption.replaceChildren(document.createTextNode(`${activeProject.title} — THUMBNAIL SHOWCASE`));
  if (activeProject.description) { const description = document.createElement("span"); description.textContent = ` ${activeProject.description}`; caption.append(description); }
  const links = Object.entries(activeProject.links || {}).filter(([, href]) => href && /^https:\/\//i.test(href));
  links.forEach(([name, href]) => { const link = document.createElement("a"); link.href = href; link.target = "_blank"; link.rel = "noreferrer"; link.textContent = ` ${name[0].toUpperCase() + name.slice(1)} ↗`; caption.append(link); });
  lightbox.querySelector(".lightbox-prev")?.toggleAttribute("hidden", images.length < 2);
  lightbox.querySelector(".lightbox-next")?.toggleAttribute("hidden", images.length < 2);
  lightbox.querySelector(".lightbox-project-prev")?.toggleAttribute("hidden", publishedProjects.length < 2);
  lightbox.querySelector(".lightbox-project-next")?.toggleAttribute("hidden", publishedProjects.length < 2);
}

function openProject(project) {
  activeProject = project; activeImageIndex = 0; paintLightboxImage();
  lightbox.classList.add("open"); lightbox.setAttribute("aria-hidden", "false"); document.body.style.overflow = "hidden";
}

function closeLightbox() {
  lightbox.classList.remove("open"); lightbox.setAttribute("aria-hidden", "true"); document.body.style.overflow = ""; activeProject = null;
}

function openAdjacentProject(direction) {
  if (!activeProject || publishedProjects.length < 2) return;
  const currentIndex = publishedProjects.findIndex((project) => project.id === activeProject.id);
  if (currentIndex < 0) return;
  const nextIndex = (currentIndex + direction + publishedProjects.length) % publishedProjects.length;
  openProject(publishedProjects[nextIndex]);
}

function initializeGalleryDragging() {
  document.addEventListener("pointerdown", (event) => {
    const row = event.target.closest(".gallery-row");
    if (!row || event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;
    activeGalleryDrag = { row, track: row.querySelector(".gallery-track"), pointerId: event.pointerId, startX: event.clientX, dragging: false };
  }, true);

  document.addEventListener("pointermove", (event) => {
    const drag = activeGalleryDrag;
    if (!drag || drag.pointerId !== event.pointerId || !drag.track) return;
    const deltaX = event.clientX - drag.startX;
    if (!drag.dragging && Math.abs(deltaX) < 8) return;
    if (!drag.dragging) {
      drag.dragging = true;
      drag.row.classList.add("is-dragging");
      drag.cycleWidth = drag.track.scrollWidth / 3;
      drag.reverse = drag.track.classList.contains("scroll-right") ? -1 : 1;
      drag.animations = drag.track.getAnimations().map((animation) => ({
        animation,
        startTime: Number(animation.currentTime) || 0,
        duration: Number(animation.effect?.getTiming().duration),
      })).filter((item) => Number.isFinite(item.duration) && item.duration > 0);
      drag.animations.forEach(({ animation }) => animation.pause());
    }
    event.preventDefault();
    if (!drag.cycleWidth) return;
    drag.animations.forEach(({ animation, startTime, duration }) => {
      const elapsed = startTime + deltaX * duration / drag.cycleWidth * drag.reverse;
      animation.currentTime = ((elapsed % duration) + duration) % duration;
    });
  }, { passive: false });

  const finishDrag = (event) => {
    const drag = activeGalleryDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    activeGalleryDrag = null;
    drag.row.classList.remove("is-dragging");
    if (drag.dragging) {
      suppressGalleryClick = true;
      drag.animations.forEach(({ animation }) => animation.play());
      window.setTimeout(() => { suppressGalleryClick = false; }, 0);
    }
  };
  document.addEventListener("pointerup", finishDrag);
  document.addEventListener("pointercancel", finishDrag);
  document.addEventListener("click", (event) => {
    if (!suppressGalleryClick || !event.target.closest(".gallery-card")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    suppressGalleryClick = false;
  }, true);
}

function initializeInteractions() {
  const menu = document.querySelector(".menu-button"); const nav = document.querySelector(".nav");
  menu?.addEventListener("click", () => { const open = nav.classList.toggle("open"); menu.setAttribute("aria-expanded", String(open)); });
  lightbox?.querySelector(".lightbox-close")?.addEventListener("click", closeLightbox);
  lightbox?.querySelector(".lightbox-project-prev")?.addEventListener("click", () => openAdjacentProject(-1));
  lightbox?.querySelector(".lightbox-project-next")?.addEventListener("click", () => openAdjacentProject(1));
  initializeGalleryDragging();
  lightbox?.querySelector(".lightbox-prev")?.addEventListener("click", () => { const length = projectImages(activeProject).length; if (length) { activeImageIndex = (activeImageIndex - 1 + length) % length; paintLightboxImage(); } });
  lightbox?.querySelector(".lightbox-next")?.addEventListener("click", () => { const length = projectImages(activeProject).length; if (length) { activeImageIndex = (activeImageIndex + 1) % length; paintLightboxImage(); } });
  lightbox?.addEventListener("click", (event) => { if (event.target === lightbox) closeLightbox(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeLightbox(); });
  revealObserver = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (entry.isIntersecting) { entry.target.classList.add("visible"); revealObserver.unobserve(entry.target); }
  }), { threshold: 0.12 });
  document.querySelectorAll(".reveal").forEach((element) => revealObserver.observe(element));
}

function renderAll(data) {
  applyIdentityAndNavigation(data); renderAbout(data); renderServices(data); renderGallery(data);
  renderTestimonials(data); renderFaqs(data); renderContact(data); renderFooter(data);
}

async function loadContent() {
  let fallback = null;
  try { fallback = JSON.parse(document.querySelector("#portfolio-content-fallback")?.textContent || "null"); } catch { /* The static fallback is optional if a browser has cached a previous build. */ }
  try {
    const response = await fetch(new URL("portfolio-content.json", document.baseURI), { cache: "no-cache" });
    if (!response.ok) throw new Error(`Content request failed (${response.status}).`);
    const data = await response.json();
    if (!isContentValid(data)) throw new Error("The content file uses an unsupported structure.");
    renderAll(data);
  } catch (error) {
    console.error("Portfolio JSON could not be loaded; using embedded fallback content.", error);
    if (isContentValid(fallback)) renderAll(fallback);
  }
}

initializeInteractions();
loadContent();
