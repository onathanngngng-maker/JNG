import {
  Document,
  Header,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import { layoutSolutionLikeUpload, paginateLikeOriginal } from "@/lib/pageLayout";
import { tidyGeneratedMath } from "@/lib/tidyMath";
import type { PageLayout } from "@/lib/types";

/**
 * Word export is a local conversion of the paper or solution already generated and shown for the PDF.
 * It does not call the model and does not use the API key.
 */

const SUPERSCRIPT: Record<string, string> = {
  "-": "⁻",
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
};

const SUBSCRIPT: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  a: "ₐ",
  e: "ₑ",
  h: "ₕ",
  i: "ᵢ",
  k: "ₖ",
  l: "ₗ",
  m: "ₘ",
  n: "ₙ",
  o: "ₒ",
  p: "ₚ",
  s: "ₛ",
  t: "ₜ",
  x: "ₓ",
};

const COMMANDS: Record<string, string> = {
  Delta: "Δ",
  delta: "δ",
  theta: "θ",
  Theta: "Θ",
  pi: "π",
  mu: "μ",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  Gamma: "Γ",
  lambda: "λ",
  Lambda: "Λ",
  omega: "ω",
  Omega: "Ω",
  phi: "φ",
  Phi: "Φ",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  epsilon: "ε",
  varepsilon: "ε",
  times: "×",
  cdot: "·",
  pm: "±",
  mp: "∓",
  approx: "≈",
  sim: "~",
  leq: "≤",
  geq: "≥",
  neq: "≠",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  circ: "°",
  degree: "°",
  left: "",
  right: "",
  quad: " ",
  qquad: "  ",
  cdots: "…",
  ldots: "…",
  dots: "…",
};

const NEW_LINE =
  /^(?:[-•*]|\d+\.|[a-z]\.|\([a-z]\)|\([ivx]+\)|q\.?\s*\d+|question\s+\d+|submit|mse\s*\d+|phy\d+|assignment\b|all answers|a scan|make sure|answer all|---|\[FIGURE)/i;

const FIGURE_LINE = /^\[FIGURE FROM ORIGINAL PAGE \d+\]$/i;

type FigureFile = {
  data: string;
  type: "png" | "jpg";
  width: number;
  height: number;
};

type Block = { kind: "text"; text: string } | { kind: "figure"; index: number };

function marks(value: string, table: Record<string, string>): string {
  return [...value].map((char) => table[char] || char).join("");
}

function convertTex(source: string): string {
  let text = source.trim();
  for (let pass = 0; pass < 8; pass += 1) {
    const next = text
      .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "($1)/($2)")
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, "√($1)")
      .replace(/\\(?:mathrm|text|textrm|textit|textbf|mathit|mathbf)\s*\{([^{}]*)\}/g, "$1");
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\\left|\\right/g, "");
  text = text.replace(/\\,/g, " ");
  text = text.replace(/\\ /g, " ");
  text = text.replace(/\\([A-Za-z]+)/g, (_, name: string) => COMMANDS[name] ?? name);
  text = text.replace(/\^\{([^{}]+)\}/g, (_, exponent: string) => marks(exponent.replace(/\s+/g, ""), SUPERSCRIPT));
  text = text.replace(/\^(-?\d+)/g, (_, exponent: string) => marks(exponent, SUPERSCRIPT));
  text = text.replace(/_\{([^{}]+)\}/g, (_, subscript: string) => marks(subscript, SUBSCRIPT));
  text = text.replace(/_([0-9A-Za-z])/g, (_, subscript: string) => marks(subscript, SUBSCRIPT));
  text = text.replace(/[{}]/g, "");
  return text.replace(/\s+/g, " ").trim();
}

/** Turn the generated paper into ordinary text a person can edit in Word. */
export function paperTextForWord(text: string): string {
  let out = tidyGeneratedMath(text.replace(/\r\n/g, "\n"));
  out = out.replace(/\$\$([\s\S]+?)\$\$/g, (_, src: string) => convertTex(src));
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_, src: string) => convertTex(src));
  out = out.replace(/\\\(([\s\S]+?)\\\)/g, (_, src: string) => convertTex(src));
  out = out.replace(/\$([^$\n]+?)\$/g, (_, src: string) => convertTex(src));
  out = out.replace(/\\(?:mathrm|text)\s*\{([^{}]*)\}/g, "$1");
  out = out.replace(/\\([A-Za-z]+)/g, (_, name: string) => COMMANDS[name] ?? name);
  return out;
}

function paragraphs(text: string): string[] {
  const restored = text.replace(/[ \t]+(?=\([a-z]\)\s+)/gi, "\n").replace(/[ \t]+(?=Q\.?\s*\d+\b)/g, "\n");
  const blocks: string[] = [];
  let current = "";
  for (const raw of restored.split("\n")) {
    const line = raw.trim();
    if (!line) {
      if (current) blocks.push(current);
      current = "";
      continue;
    }
    if (!current || NEW_LINE.test(line)) {
      if (current) blocks.push(current);
      current = line;
    } else {
      current = `${current} ${line}`;
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function questionStart(text: string, number: number): boolean {
  return new RegExp(`^(?:Q\\.?\\s*)?${number}\\.\\s+`, "i").test(text);
}

function nextQuestion(text: string): boolean {
  return /^(?:Q\.?\s*)?\d+\.\s+[A-Za-z]/.test(text);
}

/** Put each copied figure with the question part it belongs to. */
export function placePaperFigures(
  source: string,
  imageCount: number,
  anchors: string[] | undefined,
  questionNumbers: number[],
): Block[] {
  const blocks: Block[] = paragraphs(source).map((text) => ({ kind: "text", text }));
  for (let imageIndex = 0; imageIndex < imageCount; imageIndex += 1) {
    const label = anchors?.[imageIndex]?.trim().match(/^\(([a-z])\)$/i)?.[1];
    let insertAt = -1;
    if (label) {
      const at = blocks.findIndex(
        (block) => block.kind === "text" && new RegExp(`\\(${label}\\)`, "i").test(block.text),
      );
      if (at >= 0) insertAt = at + 1;
    }
    if (insertAt < 0) {
      const marker = blocks.findIndex((block) => block.kind === "text" && FIGURE_LINE.test(block.text));
      if (marker >= 0) insertAt = marker;
    }
    if (insertAt < 0) {
      const question = questionNumbers[imageIndex] ?? questionNumbers[0];
      if (question) {
        const start = blocks.findIndex((block) => block.kind === "text" && questionStart(block.text, question));
        if (start >= 0) {
          let end = start + 1;
          while (end < blocks.length) {
            const block = blocks[end];
            if (block.kind === "text" && nextQuestion(block.text) && !questionStart(block.text, question)) break;
            end += 1;
          }
          insertAt = end;
        }
      }
    }
    if (insertAt < 0) insertAt = blocks.length;
    blocks.splice(insertAt, 0, { kind: "figure", index: imageIndex });
  }
  return blocks.filter((block) => block.kind !== "text" || !FIGURE_LINE.test(block.text));
}

function textParagraph(text: string, options?: { bold?: boolean; italics?: boolean; size?: number; color?: string }) {
  return new Paragraph({
    spacing: { after: 160, line: 276 },
    children: [
      new TextRun({
        text,
        font: "Times New Roman",
        size: options?.size ?? 24,
        bold: options?.bold,
        italics: options?.italics,
        color: options?.color,
      }),
    ],
  });
}

function figureParagraph(figure: FigureFile) {
  return new Paragraph({
    spacing: { before: 120, after: 160 },
    children: [
      new ImageRun({
        type: figure.type,
        data: figure.data,
        transformation: { width: figure.width, height: figure.height },
        altText: { name: "Figure", description: "Figure copied from the uploaded paper", title: "Figure" },
      }),
    ],
  });
}

function documentFromPages(
  laid: Array<{ page: number; htmlSource: string; questionNumbers: number[] }>,
  figures: Map<string, FigureFile>,
  options: {
    title: string;
    description: string;
    header: string;
    intro: string;
    imagesFor: (page: { page: number; htmlSource: string; questionNumbers: number[] }) => {
      images: string[];
      anchors?: string[];
    };
    fallbackText: string;
  },
): Document {
  const sections = laid.flatMap((page, pageIndex) => {
    const source = paperTextForWord(page.htmlSource);
    const { images, anchors } = options.imagesFor(page);
    const blocks = placePaperFigures(source, images.length, anchors, page.questionNumbers);
    const visible = source.replace(/\[FIGURE FROM ORIGINAL PAGE \d+\]/gi, "").trim();
    if (!visible && !images.length) return [];

    const children: Paragraph[] = [];
    if (pageIndex === 0) {
      children.push(textParagraph(options.intro, { italics: true, size: 20, color: "475569" }));
    }
    for (const block of blocks) {
      if (block.kind === "text") {
        const heading = /^Solution\s+\d+\s*:/.test(block.text);
        children.push(textParagraph(block.text, heading ? { bold: true } : undefined));
        continue;
      }
      const src = images[block.index];
      const figure = src ? figures.get(src) : undefined;
      if (figure) children.push(figureParagraph(figure));
    }
    if (!children.length) return [];

    return [
      {
        properties: {
          page: {
            size: { width: "210mm" as const, height: "297mm" as const },
            margin: { top: "18mm" as const, right: "18mm" as const, bottom: "18mm" as const, left: "18mm" as const },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: `${options.header} · Page ${page.page}`,
                    font: "Times New Roman",
                    size: 18,
                    italics: true,
                    color: "64748B",
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ];
  });

  return new Document({
    title: options.title,
    description: options.description,
    sections: sections.length
      ? sections
      : [{ children: [textParagraph(options.fallbackText || "The generated text was empty.")] }],
  });
}

export function buildPastPaperDocument(
  paperText: string,
  pages: PageLayout[],
  figures: Map<string, FigureFile>,
): Document {
  return documentFromPages(paginateLikeOriginal(paperText, pages), figures, {
    title: "Generated past paper",
    description: "Editable copy of the generated past paper questions.",
    header: "Generated past paper",
    intro: "Edit any question in this document. Figures are copied from the uploaded paper.",
    imagesFor: (page) => {
      const layout = pages.find((row) => row.page === page.page);
      return { images: layout?.images ?? [], anchors: layout?.imageAnchors };
    },
    fallbackText: paperTextForWord(paperText),
  });
}

function solutionFigures(page: { htmlSource: string; questionNumbers: number[] }, paperPages: PageLayout[]) {
  const images: string[] = [];
  const anchors: string[] = [];
  for (const source of paperPages) {
    const sharesQuestion = page.questionNumbers.some((number) => source.questionNumbers.includes(number));
    source.images.forEach((src, index) => {
      const anchor = source.imageAnchors?.[index];
      const label = anchor?.trim().match(/^\(([a-z])\)$/i)?.[1];
      if (label && !new RegExp(`\\(${label}\\)`, "i").test(page.htmlSource)) return;
      if (!label && !sharesQuestion && page.questionNumbers.length) return;
      images.push(src);
      anchors.push(anchor || "");
    });
  }
  return { images, anchors };
}

export function buildSolutionDocument(
  solutionText: string,
  paperText: string,
  solutionPages: PageLayout[],
  paperPages: PageLayout[],
  figures: Map<string, FigureFile>,
): Document {
  return documentFromPages(layoutSolutionLikeUpload(solutionText, paperText, solutionPages), figures, {
    title: "Generated suggested solution",
    description: "Editable copy of the generated suggested solution.",
    header: "Generated suggested solution",
    intro: "Edit any working in this document. Figures are copied from the uploaded paper.",
    imagesFor: (page) => solutionFigures(page, paperPages),
    fallbackText: paperTextForWord(solutionText),
  });
}

function figureFromPreviewImage(img: HTMLImageElement): FigureFile | null {
  if (!img.naturalWidth || !img.naturalHeight) return null;
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(img, 0, 0);
  const maxWidth = 520;
  const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
  return {
    data: canvas.toDataURL("image/png"),
    type: "png",
    width: Math.max(1, Math.round(img.naturalWidth * scale)),
    height: Math.max(1, Math.round(img.naturalHeight * scale)),
  };
}

/** Copy the figures already drawn on the PDF preview. No network request. */
function figuresFromPreview(root: HTMLElement, pages: PageLayout[]): Map<string, FigureFile> {
  const figures = new Map<string, FigureFile>();
  const images = [...root.querySelectorAll<HTMLImageElement>(".pdf-page img")];
  const sources = pages.flatMap((page) => page.images);
  images.forEach((img, index) => {
    const figure = figureFromPreviewImage(img);
    if (!figure) return;
    const attr = img.getAttribute("src") || "";
    if (attr) figures.set(attr, figure);
    if (img.src) figures.set(img.src, figure);
    const src = sources[index];
    if (src) figures.set(src, figure);
  });
  return figures;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

async function saveDocx(filename: string, root: HTMLElement | null, text: string, doc: Document) {
  if (!root) throw new Error("The preview is not ready yet.");
  const pdfPages = [...root.querySelectorAll<HTMLElement>(".pdf-page")];
  if (!pdfPages.length) throw new Error("Nothing on the page to export.");
  if (!text.trim()) throw new Error("The generated text is empty.");
  const blob = await Packer.toBlob(doc);
  const safe = filename.toLowerCase().endsWith(".docx") ? filename : `${filename}.docx`;
  saveBlob(blob, safe);
}

export async function downloadPastPaperDocx(
  filename: string,
  root: HTMLElement | null,
  paperText: string,
  pages: PageLayout[],
) {
  if (!root) throw new Error("The preview is not ready yet.");
  // Same generated paper the PDF is built from. This stays in the browser.
  const figures = figuresFromPreview(root, pages);
  await saveDocx(filename, root, paperText, buildPastPaperDocument(paperText, pages, figures));
}

export async function downloadSolutionDocx(
  filename: string,
  root: HTMLElement | null,
  solutionText: string,
  paperText: string,
  solutionPages: PageLayout[],
  paperPages: PageLayout[],
) {
  if (!root) throw new Error("The preview is not ready yet.");
  const figures = figuresFromPreview(root, paperPages);
  await saveDocx(
    filename,
    root,
    solutionText,
    buildSolutionDocument(solutionText, paperText, solutionPages, paperPages, figures),
  );
}
