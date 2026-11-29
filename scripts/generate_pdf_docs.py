from __future__ import annotations

import re
import sys
from pathlib import Path

from pypdf import PdfReader
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

# Import all 37 topics
from pdf_content.part1 import TOPICS_PART_1
from pdf_content.part2 import TOPICS_PART_2
from pdf_content.part3 import TOPICS_PART_3
from pdf_content.part4 import TOPICS_PART_4

ALL_TOPICS = TOPICS_PART_1 + TOPICS_PART_2 + TOPICS_PART_3 + TOPICS_PART_4


def normalize_para(p: str | list[str]) -> str:
    return " ".join(s.strip() for s in p) if isinstance(p, list) else p


def count_sentences(text: str) -> int:
    parts = [p.strip() for p in re.split(r"[.!?]+", text) if p.strip()]
    return len(parts)


def validate_topics(topics: list[dict]) -> list[str]:
    errors: list[str] = []
    if len(topics) != 37:
        errors.append(f"Expected 37 topics, found {len(topics)}")
    for idx, topic in enumerate(topics, start=1):
        if topic["num"] != idx:
            errors.append(f"Topic index mismatch: expected {idx}, got {topic['num']}")
        paras = topic["paragraphs"]
        if len(paras) != 7:
            errors.append(f"Topic {idx:02d} ({topic['title']}): expected 7 paragraphs, got {len(paras)}")
        for p_idx, p_raw in enumerate(paras, start=1):
            if isinstance(p_raw, list) and len(p_raw) != 17:
                errors.append(f"Topic {idx:02d} P{p_idx}: list length is {len(p_raw)}, expected 17")
            s_count = count_sentences(normalize_para(p_raw))
            if s_count != 17:
                errors.append(f"Topic {idx:02d} P{p_idx}: expected 17 sentences, got {s_count}")
    return errors


def build_pdf(output_path: Path) -> None:
    errors = validate_topics(ALL_TOPICS)
    if errors:
        print("VALIDATION FAILED:")
        for err in errors:
            print(" -", err)
        sys.exit(1)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    styles = getSampleStyleSheet()

    title_style = ParagraphStyle(
        "TopicTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=11,
        leading=13,
        textColor=colors.HexColor("#1e1b4b"),
        spaceBefore=1,
        spaceAfter=3.5,
    )

    body_style = ParagraphStyle(
        "TopicBody",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=6.05,
        leading=7.05,
        textColor=colors.HexColor("#1e293b"),
        spaceAfter=2.6,
    )

    header_style = ParagraphStyle(
        "HeaderBanner",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=7.0,
        leading=8.5,
        textColor=colors.white,
    )

    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=letter,
        leftMargin=0.30 * inch,
        rightMargin=0.30 * inch,
        topMargin=0.26 * inch,
        bottomMargin=0.24 * inch,
        title="WorkSphere Complete Technical & Product Documentation (37 Topics)",
        author="WorkSphere Engineering",
    )

    story = []
    for idx, topic in enumerate(ALL_TOPICS):
        banner_table = Table(
            [
                [
                    Paragraph(f"WORKSPHERE DOCUMENTATION · TOPIC {topic['num']:02d} OF 37", header_style),
                    Paragraph(f"PAGE {topic['num']:02d} / 37", header_style),
                ]
            ],
            colWidths=[6.5 * inch, 1.40 * inch],
        )
        banner_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#312e81")),
                    ("ALIGN", (1, 0), (1, 0), "RIGHT"),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("LEFTPADDING", (0, 0), (-1, -1), 7),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ]
            )
        )
        story.append(banner_table)
        story.append(Spacer(1, 3))
        story.append(Paragraph(f"Topic {topic['num']:02d}: {topic['title']}", title_style))

        for p_idx, p_raw in enumerate(topic["paragraphs"], start=1):
            story.append(Paragraph(f"<b>{p_idx}.</b> {normalize_para(p_raw)}", body_style))

        if idx < len(ALL_TOPICS) - 1:
            story.append(PageBreak())

    doc.build(story)

    reader = PdfReader(str(output_path))
    page_count = len(reader.pages)
    if page_count != 37:
        print(f"PAGE COUNT ERROR: Expected 37 pages, rendered {page_count} pages!")
        for i, page in enumerate(reader.pages, start=1):
            first_line = (page.extract_text() or "").splitlines()[0:2]
            print(f"  Page {i}: {first_line}")
        sys.exit(1)

    print(f"SUCCESS: Generated {output_path} with {page_count} pages (37 topics x 7 paragraphs x 17 sentences = 4,403 sentences).")


if __name__ == "__main__":
    if "--audit" in sys.argv:
        for t in ALL_TOPICS:
            counts = [count_sentences(normalize_para(p)) for p in t["paragraphs"]]
            if counts != [17] * 7:
                print(f"T{t['num']:02d}: {counts}")
        sys.exit(0)
    out = Path(__file__).resolve().parent.parent / "docs" / "WorkSphere_Documentation_37_Pages.pdf"
    build_pdf(out)
