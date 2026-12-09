import { execFile as execFileCallback } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const PDF_HELPER_VERSION = 'inleaf-pdf-render-v1';
const helperBinPath = join(tmpdir(), PDF_HELPER_VERSION);
let compilingHelper;

const pdfHelperSwift = `import Cocoa
import PDFKit

struct PageOutput: Codable {
  let page: Int
  let width: Int
  let height: Int
  let pngPath: String
  let text: String
}

struct RenderOutput: Codable {
  let pageCount: Int
  let pages: [PageOutput]
}

func fail(_ message: String) -> Never {
  fputs(message + "\\n", stderr)
  exit(1)
}

func main() {
  let args = CommandLine.arguments
  guard args.count >= 5 else {
    fail("Usage: pdf-render <pdfPath> <outDir> <pagesCsv> <dpi>")
  }
  let pdfPath = args[1]
  let outDir = args[2]
  let pagesCsv = args[3]
  let dpi = Double(args[4]) ?? 150.0

  guard let doc = PDFDocument(url: URL(fileURLWithPath: pdfPath)) else {
    fail("无法打开 PDF 文件：\\(pdfPath)")
  }
  let pageCount = doc.pageCount
  guard pageCount > 0 else {
    fail("PDF 文件没有任何页面")
  }

  var requested: [Int] = []
  var seen = Set<Int>()
  for raw in pagesCsv.split(separator: ",") {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let num = Int(trimmed), num >= 1, num <= pageCount else { continue }
    if seen.insert(num).inserted {
      requested.append(num)
    }
  }
  if requested.isEmpty {
    fail("请求的页码超出 PDF 总页数（共 \\(pageCount) 页）")
  }

  var rendered: [PageOutput] = []
  for pageNumber in requested {
    guard let page = doc.page(at: pageNumber - 1) else { continue }
    let box = page.bounds(for: .cropBox)
    let rotated = (page.rotation % 180) != 0
    let ptWidth = max(1.0, rotated ? box.height : box.width)
    let ptHeight = max(1.0, rotated ? box.width : box.height)
    let rawScale = max(0.5, dpi / 72.0)
    let scale = min(rawScale, 1800.0 / max(ptWidth, ptHeight))
    let pxWidth = max(1, Int(round(ptWidth * scale)))
    let pxHeight = max(1, Int(round(ptHeight * scale)))

    guard let rep = NSBitmapImageRep(
      bitmapDataPlanes: nil,
      pixelsWide: pxWidth,
      pixelsHigh: pxHeight,
      bitsPerSample: 8,
      samplesPerPixel: 4,
      hasAlpha: true,
      isPlanar: false,
      colorSpaceName: .deviceRGB,
      bytesPerRow: 0,
      bitsPerPixel: 0
    ), let ctx = NSGraphicsContext(bitmapImageRep: rep) else {
      fail("无法分配图像缓冲区")
    }

    let thumb = page.thumbnail(of: NSSize(width: pxWidth, height: pxHeight), for: .cropBox)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = ctx
    NSColor.white.setFill()
    NSRect(x: 0, y: 0, width: pxWidth, height: pxHeight).fill()
    thumb.draw(
      in: NSRect(x: 0, y: 0, width: pxWidth, height: pxHeight),
      from: .zero,
      operation: .sourceOver,
      fraction: 1.0
    )
    NSGraphicsContext.restoreGraphicsState()

    guard let png = rep.representation(using: .png, properties: [:]) else {
      fail("无法编码第 \\(pageNumber) 页 PNG")
    }
    let pngPath = URL(fileURLWithPath: outDir).appendingPathComponent("page-\\(pageNumber).png").path
    do {
      try png.write(to: URL(fileURLWithPath: pngPath))
    } catch {
      fail("写入 PNG 失败：\\(error.localizedDescription)")
    }

    let text = String((page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(2500))
    rendered.append(PageOutput(page: pageNumber, width: pxWidth, height: pxHeight, pngPath: pngPath, text: text))
  }

  let encoder = JSONEncoder()
  guard let json = try? encoder.encode(RenderOutput(pageCount: pageCount, pages: rendered)),
        let output = String(data: json, encoding: .utf8) else {
    fail("无法序列化渲染结果")
  }
  print(output)
}

main()
`;

async function ensureDarwinPdfHelper() {
  try {
    const info = await stat(helperBinPath);
    if (info.isFile()) return helperBinPath;
  } catch {}

  if (!compilingHelper) {
    compilingHelper = (async () => {
      const workDir = await mkdtemp(join(tmpdir(), 'inleaf-pdf-build-'));
      try {
        const { stdout: sdkStdout } = await execFile('xcrun', ['--show-sdk-path']);
        const sdkPath = sdkStdout.trim();
        const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
        const swiftPath = join(workDir, 'pdf-render.swift');
        const tempBinPath = join(tmpdir(), `${PDF_HELPER_VERSION}-${process.pid}-${Date.now()}`);
        await writeFile(swiftPath, pdfHelperSwift, 'utf8');
        await execFile('swiftc', [
          '-swift-version',
          '5',
          '-O',
          '-sdk',
          sdkPath,
          '-target',
          `${arch}-apple-macosx12.0`,
          '-framework',
          'Cocoa',
          '-framework',
          'PDFKit',
          swiftPath,
          '-o',
          tempBinPath,
        ]);
        await rename(tempBinPath, helperBinPath);
        return helperBinPath;
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    })().finally(() => {
      compilingHelper = null;
    });
  }
  return compilingHelper;
}

function normalizeRequestedPages({ pages, page, maxPages }) {
  let list = [];
  if (Array.isArray(pages) && pages.length > 0) {
    list = pages.map((n) => Number(n));
  } else if (page !== undefined && page !== null) {
    list = [Number(page)];
  } else {
    list = [1];
  }
  const unique = [];
  for (const n of list) {
    if (Number.isInteger(n) && n >= 1 && !unique.includes(n)) unique.push(n);
    if (unique.length >= maxPages) break;
  }
  return unique.length > 0 ? unique : [1];
}

export async function renderPdfPages(
  pdfPath,
  { pages, page, dpi = 150, maxPages = 5 } = {},
) {
  const targetPages = normalizeRequestedPages({ pages, page, maxPages });
  const numericDpi = Math.max(72, Math.min(300, Number(dpi) || 150));
  const outDir = await mkdtemp(join(tmpdir(), 'inleaf-pdf-pages-'));

  try {
    if (process.platform === 'darwin') {
      const bin = await ensureDarwinPdfHelper();
      const { stdout } = await execFile(
        bin,
        [pdfPath, outDir, targetPages.join(','), String(numericDpi)],
        { maxBuffer: 4 * 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout);
      const resultPages = [];
      for (const item of parsed.pages || []) {
        const bytes = await readFile(item.pngPath);
        resultPages.push({
          page: item.page,
          width: item.width,
          height: item.height,
          text: item.text || '',
          mimeType: 'image/png',
          dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
        });
      }
      return { pageCount: parsed.pageCount, pages: resultPages };
    }

    // Non-macOS fallback using pdftoppm when installed
    const resultPages = [];
    for (const pageNum of targetPages) {
      const prefix = join(outDir, `page-${pageNum}`);
      try {
        await execFile('pdftoppm', [
          '-png',
          '-r',
          String(numericDpi),
          '-f',
          String(pageNum),
          '-l',
          String(pageNum),
          '-singlefile',
          pdfPath,
          prefix,
        ]);
      } catch (error) {
        if (error.code === 'ENOENT') {
          throw new Error('当前系统缺少 PDF 渲染工具（请安装 poppler-utils / pdftoppm）');
        }
        throw error;
      }
      const bytes = await readFile(`${prefix}.png`);
      resultPages.push({
        page: pageNum,
        text: '',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
      });
    }
    return { pageCount: null, pages: resultPages };
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

export function isSupportedImagePath(filePath) {
  return Boolean(IMAGE_MIME[extname(String(filePath || '')).toLowerCase()]);
}

export async function readImageDataUrl(filePath, maxBytes = 8 * 1024 * 1024) {
  const mimeType = IMAGE_MIME[extname(String(filePath || '')).toLowerCase()];
  if (!mimeType) {
    throw new Error('暂不支持读取该图片格式（支持 png/jpg/jpeg/webp/gif）');
  }
  const info = await stat(filePath);
  if (!info.isFile()) throw new Error('目标不是普通文件');
  if (info.size > maxBytes) {
    throw new Error(`图片过大（${info.size} 字节，上限 ${maxBytes} 字节）`);
  }
  const bytes = await readFile(filePath);
  return {
    size: info.size,
    mimeType,
    dataUrl: `data:${mimeType};base64,${bytes.toString('base64')}`,
  };
}
