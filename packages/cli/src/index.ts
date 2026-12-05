#!/usr/bin/env node

import path from "node:path"
import { fileURLToPath } from "node:url"
import { Command } from "commander"
import { scanCommand } from "./commands/scan.js"
import { organizeCommand } from "./commands/organize.js"
import { listCommand } from "./commands/list.js"
import { processCommand } from "./commands/process.js"
import { cleanCommand } from "./commands/clean.js"
import { splitCommand } from "./commands/split.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, "..", "..", "..")
const INBOX = path.join(ROOT, "data", "inbox")
const LIBRARY = path.join(ROOT, "data", "library")

const program = new Command()

program
  .name("gruva")
  .description("Marching band sheet music digitization tool")
  .version("0.1.0")

program
  .command("scan")
  .description("Scan images in inbox and show OCR results")
  .option("--inbox <path>", "inbox directory", INBOX)
  .action(async (opts: { inbox: string }) => {
    await scanCommand(opts.inbox)
  })

program
  .command("organize")
  .description("Process inbox images and move to library")
  .option("--inbox <path>", "inbox directory", INBOX)
  .option("--library <path>", "library directory", LIBRARY)
  .action(async (opts: { inbox: string; library: string }) => {
    await organizeCommand(opts.inbox, opts.library)
  })

program
  .command("list")
  .description("Browse and search the library")
  .option("--library <path>", "library directory", LIBRARY)
  .option("-t, --title <title>", "filter by song title")
  .option("-i, --instrument <instrument>", "filter by instrument")
  .option("-a, --arranger <arranger>", "filter by arranger")
  .action(
    async (opts: {
      library: string
      title?: string
      instrument?: string
      arranger?: string
    }) => {
      await listCommand(opts.library, {
        title: opts.title,
        instrument: opts.instrument,
        arranger: opts.arranger,
      })
    }
  )

program
  .command("split")
  .description("Split PDFs into individual page PNGs")
  .argument("<input>", "PDF file or directory of PDFs")
  .argument("<output>", "output directory for page PNGs")
  .action(async (input: string, output: string) => {
    await splitCommand(
      path.resolve(input),
      path.resolve(output),
    )
  })

program
  .command("clean")
  .description("Split and clean (crop, orient, deskew) without OCR")
  .argument("<input>", "file or directory of PDFs/images")
  .argument("<output>", "output directory for cleaned PNGs")
  .action(async (input: string, output: string) => {
    await cleanCommand(
      path.resolve(input),
      path.resolve(output),
    )
  })

program
  .command("process")
  .description(
    "Split, clean, OCR, and save pages to an output directory with metadata filenames",
  )
  .argument("<input>", "file or directory of PDFs/images")
  .argument("<output>", "output directory for cleaned, named pages")
  .action(async (input: string, output: string) => {
    await processCommand(
      path.resolve(input),
      path.resolve(output),
    )
  })

program.parse()
