// What the people of a page typed and what visitors sent in are two tags in the file, and one list for whoever reads it.
export const STORE = "claude";
export const VISITORS = "claude-visitors";

/** Where both hold a path, the one of the people counts, and theirs come first. The locks of the visitors stay out. */
export const joined = (own, visitors) => (visitors ? { ...own, docs: { ...own?.docs, ...visitors.docs, ...own?.docs } } : own);
