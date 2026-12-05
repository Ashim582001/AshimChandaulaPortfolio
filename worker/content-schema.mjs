const ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const HASH_LINK = /^#[a-z][a-z0-9_-]*$/i;

function text(value, max = 10000) {
  return typeof value === "string" && value.length <= max;
}

function id(value) {
  return typeof value === "string" && ID.test(value);
}

function uniqueIds(items) {
  if (!Array.isArray(items)) return false;
  const seen = new Set();
  for (const item of items) {
    if (!item || !id(item.id) || seen.has(item.id)) return false;
    seen.add(item.id);
  }
  return true;
}

function safeUrl(value, { optional = true, email = false, hash = false } = {}) {
  if (value === "" && optional) return true;
  if (typeof value !== "string" || value.length > 2048) return false;
  if (hash && HASH_LINK.test(value)) return true;
  if (email && /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(value)) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function imageRef(value) {
  if (!value || !text(value.path, 2048) || !value.path) return false;
  const validPath = value.path.startsWith("assets/") && !value.path.split("/").includes("..") || safeUrl(value.path, { optional: false });
  return validPath && text(value.alt || "", 500) && text(value.cardQuery || "", 300) && text(value.lightboxQuery || "", 300);
}

export function validatePortfolioContent(content) {
  if (!content || content.schemaVersion !== 2) return { ok: false, error: "Unsupported content schema version." };
  const requiredObjects = [content.meta, content.brand, content.headerContact, content.hero, content.about, content.services, content.showcase, content.testimonials, content.faq, content.contact, content.footer];
  if (requiredObjects.some((value) => !value || typeof value !== "object")) return { ok: false, error: "A required content section is missing." };

  for (const value of [content.meta.title, content.meta.description, content.brand.name, content.brand.accent, content.brand.homeLabel, content.headerContact.label, content.hero.eyebrow, content.hero.title, content.hero.subtitle, content.about.eyebrow, content.about.title, content.about.profileImageAlt, content.about.badgeTitle, content.about.badgeSubtitle, content.about.lead?.prefix, content.about.lead?.name, content.about.lead?.suffix, content.services.eyebrow, content.services.title, content.services.description, content.showcase.eyebrow, content.showcase.title, content.showcase.description, content.testimonials.eyebrow, content.testimonials.title, content.testimonials.description, content.faq.eyebrow, content.faq.title, content.faq.description, content.contact.eyebrow, content.contact.title, content.contact.description, content.contact.email, content.contact.phone, content.contact.location, content.footer.brand, content.footer.tagline, content.footer.backToTop, content.footer.copyright]) {
    if (!text(value)) return { ok: false, error: "A text field is invalid or too long." };
  }
  if (!safeUrl(content.headerContact.href, { optional: false, hash: true }) || !safeUrl(content.hero.primaryAction?.href, { optional: false, hash: true }) || !safeUrl(content.hero.secondaryAction?.href, { optional: false, hash: true })) return { ok: false, error: "A navigation link is invalid." };
  if (!imageRef({ path: content.about.profileImage, alt: content.about.profileImageAlt })) return { ok: false, error: "The profile image path is invalid." };
  if (!Array.isArray(content.navigation) || !uniqueIds(content.navigation) || content.navigation.some((item) => !text(item.label, 100) || !safeUrl(item.href, { optional: false, hash: true }))) return { ok: false, error: "Navigation entries are invalid." };
  if (!Array.isArray(content.about.paragraphs) || !uniqueIds(content.about.paragraphs) || content.about.paragraphs.some((item) => !text(item.text))) return { ok: false, error: "About paragraphs are invalid." };

  const services = content.services.items;
  if (!Array.isArray(services) || services.length > 30 || !uniqueIds(services) || services.some((item) => !text(item.title, 160) || !text(item.description))) return { ok: false, error: "Service entries are invalid." };

  const tracks = content.showcase.tracks;
  const projects = content.showcase.projects;
  if (!Array.isArray(tracks) || tracks.length !== 3 || !uniqueIds(tracks) || tracks.some((track) => !Number.isInteger(track.row) || track.row < 1 || track.row > 3 || !["left", "right"].includes(track.direction) || !["normal", "slower"].includes(track.speed))) return { ok: false, error: "Showcase tracks are invalid." };
  if (!Array.isArray(projects) || projects.length > 200 || !uniqueIds(projects)) return { ok: false, error: "Project entries are invalid." };
  for (const project of projects) {
    if (![project.title, project.shortDescription, project.description, project.category, project.date, project.role, project.objective, project.process, project.designSystem].every((value) => text(value)) || !Array.isArray(project.tools) || project.tools.some((value) => !text(value, 100)) || !Array.isArray(project.technologies) || project.technologies.some((value) => !text(value, 100))) return { ok: false, error: "A project field is invalid." };
    if (!imageRef(project.coverImage) || !Array.isArray(project.galleryImages) || project.galleryImages.length > 24 || project.galleryImages.some((image) => !imageRef(image))) return { ok: false, error: "A project image is invalid." };
    if (!project.links || !safeUrl(project.links.website) || !safeUrl(project.links.behance) || !safeUrl(project.links.instagram)) return { ok: false, error: "A project link is invalid." };
    if (typeof project.featured !== "boolean" || typeof project.published !== "boolean" || !Number.isInteger(project.order) || project.order < 0 || !Number.isInteger(project.row) || project.row < 1 || project.row > 3) return { ok: false, error: "Project ordering or status is invalid." };
  }

  for (const [section, key, max] of [[content.testimonials, "items", 100], [content.faq, "items", 100]]) {
    if (!Array.isArray(section[key]) || section[key].length > max || !uniqueIds(section[key])) return { ok: false, error: "A repeatable section contains invalid entries." };
    for (const item of section[key]) {
      const values = section === content.faq ? [item.question, item.answer] : [item.name, item.role, item.text];
      if (values.some((value) => !text(value)) || (section === content.testimonials && (!Number.isInteger(item.stars) || item.stars < 0 || item.stars > 5 || !imageRef(item.image)))) return { ok: false, error: "A repeatable entry has invalid fields." };
    }
  }

  if (!Array.isArray(content.contact.socials) || content.contact.socials.length > 40 || !uniqueIds(content.contact.socials) || content.contact.socials.some((item) => !text(item.key, 40) || !text(item.label, 100) || !text(item.display, 200) || !safeUrl(item.href, { email: true }))) return { ok: false, error: "Social links are invalid." };
  if (!content.contact.resume || !text(content.contact.resume.label, 120) || !(content.contact.resume.path === "" || imageRef({ path: content.contact.resume.path, alt: "" }))) return { ok: false, error: "Resume file reference is invalid." };
  if (content.contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(content.contact.email)) return { ok: false, error: "Contact email is invalid." };
  return { ok: true };
}

export function validateUploadMetadata(contentType, fileName, byteLength) {
  if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > 8 * 1024 * 1024) return { ok: false, error: "Files must be smaller than 8 MB." };
  if (typeof fileName !== "string" || fileName.length > 180 || /[\\/\u0000-\u001f]/.test(fileName)) return { ok: false, error: "File name is invalid." };
  const extension = fileName.split(".").pop()?.toLowerCase();
  const valid = {
    "image/jpeg": ["jpg", "jpeg"],
    "image/png": ["png"],
    "image/webp": ["webp"],
    "application/pdf": ["pdf"],
  };
  if (!valid[contentType] || !valid[contentType].includes(extension)) return { ok: false, error: "Only JPG, PNG, WebP images and PDF resumes are accepted." };
  return { ok: true };
}

export function validateUploadSignature(contentType, bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  if (contentType === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === "image/png") return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte);
  if (contentType === "image/webp") return String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
  if (contentType === "application/pdf") return String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
  return false;
}
