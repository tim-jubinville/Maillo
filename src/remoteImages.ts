const CSS_URL = /(url\(\s*["']?\s*)(?:http:)?\/\//gi;
const secureCss = (css: string) => css.replace(CSS_URL, '$1https://');

/**
 * Asks for an email's images over https. Browsers do this by themselves on an https page, but not in the iOS and
 * Mac apps, whose pages have their own scheme: there, http:// images are refused and //host ones point at the app.
 * Links are left alone.
 */
export function secureImages(el: Element) {
  for (const name of ['src', 'background', 'poster']) {
    const v = el.getAttribute(name);
    if (v && /^\s*(http:)?\/\//i.test(v)) el.setAttribute(name, v.replace(/^\s*(http:)?\/\//i, 'https://'));
  }
  const set = el.getAttribute('srcset');
  if (set) el.setAttribute('srcset', set.replace(/(^|,\s*|\s)(?:http:)?\/\//gi, '$1https://'));
  const style = el.getAttribute('style');
  if (style && /url\(/i.test(style)) {
    const css = secureCss(style);
    if (css !== style) el.setAttribute('style', css);
  }
  if (el.tagName === 'STYLE' && el.textContent) {
    const css = secureCss(el.textContent);
    if (css !== el.textContent) el.textContent = css;
  }
}
