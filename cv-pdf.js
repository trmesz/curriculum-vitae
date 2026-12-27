const PAGE_WIDTH = 794;
const WIDTH_STEP = 20;
const A4_WIDTH_PT = 595.28;
const FONT_FAMILY = "CV";
const LINE_HEIGHT = 1.55;
const FONT_ASCENT = 1.0791;
const FONT_DESCENT = 0.251;
const FONT_FILES = {
    normal: "Selawik-Regular.ttf",
    bold: "Selawik-Bold.ttf",
    italic: "CV-Oblique.ttf"
};

let fontsPromise;

function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let start = 0; start < bytes.length; start += 8192) {
        binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
    }
    return btoa(binary);
}

async function fetchFont([style, file]) {
    const response = await fetch(new URL(`fonts/${file}`, import.meta.url));
    if (!response.ok) {
        throw new Error(`${file}: ${response.status}`);
    }
    return { style, file, data: toBase64(await response.arrayBuffer()) };
}

function loadFonts() {
    fontsPromise ??= Promise.all(Object.entries(FONT_FILES).map(fetchFont)).catch(error => {
        fontsPromise = undefined;
        throw error;
    });
    return fontsPromise;
}

function cleanText(node) {
    return node.textContent.replace(/\s+/g, " ").trim();
}

function readRuns(element) {
    return [...element.childNodes].map(node => ({
        text: node.textContent.replace(/\s+/g, " "),
        style: node.nodeName === "EM" ? "italic" : "normal"
    }));
}

function readCv(page) {
    const all = (selector, root = page) => [...root.querySelectorAll(selector)];
    const text = (selector, root = page) => cleanText(root.querySelector(selector));
    const phone = text(".tel");
    const [education, languages, interests] = all("aside section");

    return {
        name: text("h1"),
        intro: text(".intro"),
        contactTitle: text("header h2"),
        phone,
        phoneUrl: `tel:${phone.replaceAll(" ", "")}`,
        mail: text(".mail"),
        jobsTitle: text(".content h2"),
        jobs: all(".job").map(job => ({
            title: text("h3", job),
            meta: readRuns(job.querySelector(".meta")),
            tasks: all("li", job).map(cleanText)
        })),
        educationTitle: text("h2", education),
        education: all(".education-item", education).map(item => ({
            degree: text("strong", item),
            details: all("span", item).map(cleanText)
        })),
        languagesTitle: text("h2", languages),
        languages: all(".language", languages).map(language => ({
            name: text("span", language),
            level: text(".level", language)
        })),
        interestsTitle: text("h2", interests),
        interests: all(".tag", interests).map(cleanText),
        footer: cleanText(page.querySelector("footer").firstChild)
    };
}

function readColors() {
    const root = getComputedStyle(document.documentElement);
    const names = ["ink", "muted", "line", "accent", "soft", "white"];
    return Object.fromEntries(names.map(name => [name, root.getPropertyValue(`--${name}`).trim()]));
}

function toPdfColor(hex) {
    return [1, 3, 5].map(start => (parseInt(hex.slice(start, start + 2), 16) / 255).toFixed(4));
}

function createDocument(fonts, width) {
    const doc = new window.jspdf.jsPDF({ unit: A4_WIDTH_PT / width, format: "a4", compress: true, putOnlyUsedFonts: true });
    for (const { style, file, data } of fonts) {
        doc.addFileToVFS(file, data);
        doc.addFont(file, FONT_FAMILY, style);
    }
    doc.setProperties({ title: "CV - Tristan Meszaros", author: "Tristan Meszaros" });
    doc.setLanguage("fr");
    return doc;
}

function createPen(doc) {
    const setFont = (size, style) => {
        doc.setFont(FONT_FAMILY, style);
        doc.setFontSize(size * doc.internal.scaleFactor);
    };

    const measure = (text, size, style = "normal") => {
        setFont(size, style);
        return doc.getTextWidth(text);
    };

    const write = (text, x, top, { size, color, style = "normal", lineHeight = LINE_HEIGHT, spacing = 0 }) => {
        const leading = (lineHeight - FONT_ASCENT - FONT_DESCENT) / 2;
        setFont(size, style);
        doc.setTextColor(color);
        doc.text(text, x, top + (leading + FONT_ASCENT) * size, { charSpace: spacing * size });
        return top + lineHeight * size;
    };

    const breakLines = (runs, width, size) => {
        const lines = [[]];
        let used = 0;
        for (const { text, style } of runs) {
            for (const word of text.match(/ |[^ ]+/g) ?? []) {
                const wordWidth = measure(word, size, style);
                if (word !== " " && used > 0 && used + wordWidth > width) {
                    lines.push([]);
                    used = 0;
                }
                const line = lines[lines.length - 1];
                if (word === " " && line.length === 0) {
                    continue;
                }
                const last = line[line.length - 1];
                if (last?.style === style) {
                    last.text += word;
                } else {
                    line.push({ text: word, style });
                }
                used += wordWidth;
            }
        }
        return lines;
    };

    const paragraph = (runs, x, top, width, options) => {
        let bottom = top;
        for (const line of breakLines(runs, width, options.size)) {
            let cursor = x;
            const lineTop = bottom;
            for (const { text, style } of line) {
                bottom = write(text, cursor, lineTop, { ...options, style });
                cursor += measure(text, options.size, style);
            }
        }
        return bottom;
    };

    const box = (x, y, width, height, color) => {
        doc.setFillColor(...toPdfColor(color));
        doc.rect(x, y, width, height, "F");
    };

    const dot = (x, y, radius, color) => {
        doc.setFillColor(...toPdfColor(color));
        doc.circle(x, y, radius, "F");
    };

    const pill = (x, y, width, height, fill, stroke) => {
        doc.setFillColor(...toPdfColor(fill));
        doc.setDrawColor(...toPdfColor(stroke));
        doc.setLineWidth(1);
        doc.roundedRect(x + 0.5, y + 0.5, width - 1, height - 1, (height - 1) / 2, (height - 1) / 2, "FD");
    };

    return { measure, write, paragraph, box, dot, pill };
}

function drawCv(doc, cv, colors) {
    const pen = createPen(doc);
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const plain = text => [{ text, style: "normal" }];
    const heading = (text, x, top) =>
        pen.write(text.toLocaleUpperCase("fr"), x, top, { size: 10.56, color: colors.accent, style: "bold", spacing: 0.16 }) + 10;

    const drawHeader = () => {
        const left = 28;
        let y = pen.write(cv.name, left, 20, { size: 35.2, color: colors.ink, style: "bold", lineHeight: 1, spacing: -0.04 }) + 6;
        y = pen.paragraph(plain(cv.intro), left, y, 680, { size: 13.12, color: colors.muted, lineHeight: 1.35 }) + 10;
        y = heading(cv.contactTitle, left, y);

        const contact = { size: 12.16, color: colors.ink };
        const phoneWidth = pen.measure(cv.phone, contact.size);
        const bottom = pen.write(cv.phone, left, y, contact);
        doc.link(left, y, phoneWidth, bottom - y, { url: cv.phoneUrl });
        pen.write(cv.mail, left + phoneWidth + 14, y, contact);

        pen.box(0, bottom + 16, pageWidth, 1, colors.line);
        return bottom + 17;
    };

    const drawJob = (job, top, right) => {
        const left = 47;
        const taskLeft = left + 18;
        const task = { size: 12.16, color: colors.ink, lineHeight: 1.3 };
        let y = pen.write(job.title, left, top, { size: 14.4, color: colors.ink, style: "bold" }) + 2;
        y = pen.paragraph(job.meta, left, y, right - left, { size: 11.84, color: colors.muted }) + 5;
        job.tasks.forEach((text, index) => {
            y += index > 0 ? 2 : 0;
            pen.dot(taskLeft - 6, y + task.size * task.lineHeight / 2 + 0.8, 1.9, colors.ink);
            y = pen.paragraph(plain(text), taskLeft, y, right - taskLeft, task);
        });
        pen.box(28, top, 2, y - top, colors.line);
        pen.dot(29, top + 8.5, 3.5, colors.accent);
        return y;
    };

    const drawJobs = (top, right) => {
        let y = heading(cv.jobsTitle, 28, top + 18) - 12;
        for (const job of cv.jobs) {
            y = drawJob(job, y + 12, right - 28);
        }
        return y + 22;
    };

    const drawEducation = (left, top) => {
        const size = 11.84;
        let y = heading(cv.educationTitle, left, top);
        for (const { degree, details } of cv.education) {
            y = pen.write(degree, left, y, { size, color: colors.ink, style: "bold" }) + 3;
            for (const detail of details) {
                y = pen.write(detail, left, y, { size, color: colors.muted });
            }
        }
        return y;
    };

    const drawLanguages = (left, top, right) => {
        const size = 11.84;
        let y = heading(cv.languagesTitle, left, top);
        cv.languages.forEach(({ name, level }, index) => {
            if (index > 0) {
                pen.box(left, y, right - left, 1, colors.line);
                y += 1;
            }
            pen.write(name, left, y + 4, { size, color: colors.ink });
            y = pen.write(level, right - pen.measure(level, size), y + 4, { size, color: colors.muted }) + 4;
        });
        return y;
    };

    const drawInterests = (left, top, right) => {
        const size = 11.84;
        const height = size * LINE_HEIGHT + 8;
        let x = left;
        let y = heading(cv.interestsTitle, left, top);
        for (const interest of cv.interests) {
            const width = pen.measure(interest, size) + 14;
            if (x > left && x + width > right) {
                x = left;
                y += height + 8;
            }
            pen.pill(x, y, width, height, colors.white, colors.line);
            pen.write(interest, x + 7, y + 4, { size, color: colors.ink });
            x += width + 8;
        }
        return y + height;
    };

    const drawAside = (left, top) => {
        const textLeft = left + 19;
        const right = pageWidth - 18;
        pen.box(left, top, pageWidth - left, pageHeight - top, colors.soft);
        pen.box(left, top, 1, pageHeight - top, colors.line);
        let y = drawEducation(textLeft, top + 18) + 15;
        y = drawLanguages(textLeft, y, right) + 15;
        return drawInterests(textLeft, y, right) + 22;
    };

    const drawFooter = top => {
        const size = 12.8;
        pen.box(0, top, pageWidth, pageHeight - top, colors.white);
        pen.box(0, top, pageWidth, 1, colors.line);
        return pen.write(cv.footer, (pageWidth - pen.measure(cv.footer, size)) / 2, top + 19, { size, color: colors.muted }) + 18;
    };

    pen.box(0, 0, pageWidth, pageHeight, colors.white);
    const mainTop = drawHeader();
    const asideLeft = pageWidth * 1.65 / 2.4;
    const mainBottom = Math.max(drawJobs(mainTop, asideLeft), drawAside(asideLeft, mainTop));
    return drawFooter(mainBottom) <= pageHeight;
}

export async function downloadCvPdf(page, filename) {
    const fonts = await loadFonts();
    const cv = readCv(page);
    const colors = readColors();
    let width = PAGE_WIDTH;
    let doc = createDocument(fonts, width);
    while (!drawCv(doc, cv, colors)) {
        width += WIDTH_STEP;
        doc = createDocument(fonts, width);
    }
    await doc.save(filename, { returnPromise: true });
}
