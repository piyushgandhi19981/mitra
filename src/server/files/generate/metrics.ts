/**
 * Estimates how wide text will be in fonts that only exist on the reader's computer. The numbers are the advance
 * widths of Calibri (via the metric-compatible Carlito) and of a typical Devanagari typeface, in 1/1000 em.
 */

const parse = (numbers: string) => numbers.split(" ").map(Number);

/** U+0020 to U+007E. */
const REGULAR = parse(
  "226 326 401 498 507 715 682 221 303 303 498 498 250 306 252 386 507 507 507 507 507 507 507 507 507 507 268 268 498 498 498 463 " +
    "894 579 544 533 615 488 459 631 623 252 319 520 420 855 646 662 517 673 543 459 487 642 567 890 519 487 468 307 386 307 498 498 " +
    "291 479 525 423 525 498 305 471 525 229 239 455 229 799 525 527 525 525 349 391 335 525 452 715 433 453 395 314 460 314 498",
);
const BOLD = parse(
  "226 326 438 498 507 729 705 233 312 312 498 498 258 306 267 430 507 507 507 507 507 507 507 507 507 507 276 276 498 498 498 463 " +
    "898 606 561 529 630 488 459 637 631 267 331 547 423 874 659 676 532 686 563 473 495 653 591 906 551 520 478 325 430 325 498 498 " +
    "300 494 537 418 537 503 316 474 537 246 255 480 246 813 537 538 537 537 355 399 347 537 473 745 459 474 397 344 475 344 498",
);
/** U+0900 to U+0970. Marks that sit above or below a letter are 0. */
const DEVANAGARI = parse(
  "0 0 0 202 764 764 1022 491 491 548 785 853 699 553 553 553 553 1023 1023 1023 1023 768 818 563 591 637 635 701 742 756 742 504 " +
    "581 535 563 723 570 639 531 615 555 555 568 771 571 703 598 580 409 409 678 760 760 556 680 578 676 531 0 259 0 467 259 259 259 0 " +
    "0 0 0 0 0 0 0 259 259 259 259 0 273 259 912 0 0 0 0 0 0 0 768 818 563 742 535 563 771 580 853 699 0 0 379 599 " +
    "520 520 520 520 520 520 520 520 520 520 426",
);
const VIRAMA = 0x94d;
/** A consonant that joins the next one loses roughly its vertical stem. */
const JOINED = 230;

const MARK = /\p{M}/u;

function charWidth(code: number, bold: boolean): number {
  if (code < 0x20) return 0;
  if (code <= 0x7e) return (bold ? BOLD : REGULAR)[code - 0x20]!;
  if (code >= 0x900 && code <= 0x970) return DEVANAGARI[code - 0x900]! * (bold ? 1.05 : 1);
  if (code === 0x2014 || code === 0x2192 || code === 0x2190) return 905;
  if (code >= 0x2018 && code <= 0x201a) return 254;
  if (code >= 0x201c && code <= 0x201e) return 425;
  if (code >= 0x200b && code <= 0x200f) return 0;
  if (MARK.test(String.fromCodePoint(code))) return 0;
  if ((code >= 0x2e80 && code <= 0xd7af) || (code >= 0xf900 && code <= 0xff60)) return 1000;
  if (code > 0xffff) return 1200;
  return code < 0x250 ? 530 : 600;
}

/** Width in em: multiply by the font size to get points. */
export function textWidth(text: string, bold = false): number {
  let width = 0;
  let previous = 0;
  for (const character of text) {
    const code = character.codePointAt(0)!;
    width += charWidth(code, bold);
    if (previous === VIRAMA && code >= 0x915 && code <= 0x939) width -= JOINED;
    previous = code;
  }
  return width / 1000;
}

/** Number of lines the text takes when wrapped at `maxWidth` em. Words longer than a line are broken. */
export function countLines(text: string, maxWidth: number, bold = false): number {
  let lines = 0;
  for (const paragraph of text.split("\n")) {
    lines += 1;
    let used = 0;
    for (const word of paragraph.match(/[^\s/–—-]*[\s/–—-]*/g) ?? []) {
      const visible = textWidth(word.trimEnd(), bold);
      if (used > 0 && used + visible > maxWidth) {
        lines += 1;
        used = 0;
      }
      if (visible > maxWidth) {
        const extra = Math.ceil(visible / maxWidth) - 1;
        lines += extra;
        used = visible - extra * maxWidth;
      } else used += textWidth(word, bold);
    }
  }
  return lines;
}
