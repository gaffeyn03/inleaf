#!/usr/bin/env node
import { execFile as execFileCallback } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

if (process.platform !== 'darwin') {
  console.error('build-macos-app.mjs 仅支持 macOS。');
  process.exit(1);
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let outPath = '/Applications/inleaf.app';

const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') {
    if (!args[i + 1]) throw new Error('--out 需要指定输出 .app 路径');
    outPath = resolve(args[i + 1]);
    i++;
  } else if (args[i] === '--help' || args[i] === '-h') {
    console.log('用法：npm run macos:app -- [--out /Applications/inleaf.app]');
    process.exit(0);
  }
}

const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'));
const version = String(pkg.version || '0.8.6');

function swiftString(value) {
  return JSON.stringify(String(value));
}

const iconGeneratorSwift = `import Cocoa

func main() {
  guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: icon-gen <out.png>\\n", stderr)
    exit(1)
  }
  let outPath = CommandLine.arguments[1]
  let size = 1024
  guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: size,
    pixelsHigh: size,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  ) else {
    fputs("Failed to allocate bitmap\\n", stderr)
    exit(1)
  }

  guard let nsCtx = NSGraphicsContext(bitmapImageRep: rep) else {
    fputs("Failed to create graphics context\\n", stderr)
    exit(1)
  }

  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = nsCtx
  let cg = nsCtx.cgContext
  cg.setAllowsAntialiasing(true)
  cg.setShouldAntialias(true)

  let tileRect = CGRect(x: 100, y: 100, width: 824, height: 824)
  let tilePath = CGPath(roundedRect: tileRect, cornerWidth: 185, cornerHeight: 185, transform: nil)

  cg.saveGState()
  cg.setShadow(
    offset: CGSize(width: 0, height: -14),
    blur: 28,
    color: NSColor(white: 0, alpha: 0.16).cgColor
  )
  cg.addPath(tilePath)
  cg.setFillColor(NSColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 1.0).cgColor)
  cg.fillPath()
  cg.restoreGState()

  cg.saveGState()
  cg.addPath(tilePath)
  cg.clip()
  if let gradient = CGGradient(
    colorsSpace: CGColorSpaceCreateDeviceRGB(),
    colors: [
      NSColor(srgbRed: 0.965, green: 0.985, blue: 0.972, alpha: 1.0).cgColor,
      NSColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 1.0).cgColor
    ] as CFArray,
    locations: [0.0, 1.0]
  ) {
    cg.drawLinearGradient(
      gradient,
      start: CGPoint(x: 512, y: 100),
      end: CGPoint(x: 512, y: 924),
      options: []
    )
  }
  cg.restoreGState()

  cg.addPath(tilePath)
  cg.setStrokeColor(NSColor(srgbRed: 0.855, green: 0.902, blue: 0.871, alpha: 1.0).cgColor)
  cg.setLineWidth(3.0)
  cg.strokePath()

  // Flip Y so SVG viewBox (0 0 128 128) coordinates map 1:1
  cg.saveGState()
  cg.translateBy(x: 0, y: CGFloat(size))
  cg.scaleBy(x: 1.0, y: -1.0)

  let logoBoxSize: CGFloat = 540.0
  let origin = (CGFloat(size) - logoBoxSize) / 2.0
  let scale = logoBoxSize / 128.0
  cg.translateBy(x: origin, y: origin)
  cg.scaleBy(x: scale, y: scale)

  // Leaf (#6ac52a)
  let leafPath = CGMutablePath()
  leafPath.move(to: CGPoint(x: 16, y: 45))
  leafPath.addCurve(to: CGPoint(x: 51, y: 7), control1: CGPoint(x: 5, y: 21), control2: CGPoint(x: 25, y: 8))
  leafPath.addCurve(to: CGPoint(x: 23, y: 46), control1: CGPoint(x: 52, y: 30), control2: CGPoint(x: 42, y: 46))
  leafPath.addLine(to: CGPoint(x: 37, y: 22))
  leafPath.addCurve(to: CGPoint(x: 16, y: 45), control1: CGPoint(x: 27, y: 30), control2: CGPoint(x: 21, y: 38))
  leafPath.closeSubpath()
  cg.addPath(leafPath)
  cg.setFillColor(NSColor(srgbRed: 0x6a / 255.0, green: 0xc5 / 255.0, blue: 0x2a / 255.0, alpha: 1.0).cgColor)
  cg.fillPath()

  // Stem (#00562d)
  let stemPath = CGPath(roundedRect: CGRect(x: 14, y: 55, width: 22, height: 62), cornerWidth: 11, cornerHeight: 11, transform: nil)
  cg.addPath(stemPath)
  cg.setFillColor(NSColor(srgbRed: 0x00 / 255.0, green: 0x56 / 255.0, blue: 0x2d / 255.0, alpha: 1.0).cgColor)
  cg.fillPath()

  // Arch (#00562d)
  let archPath = CGMutablePath()
  archPath.move(to: CGPoint(x: 52, y: 106))
  archPath.addLine(to: CGPoint(x: 52, y: 74))
  archPath.addCurve(to: CGPoint(x: 83, y: 42), control1: CGPoint(x: 52, y: 55), control2: CGPoint(x: 65, y: 42))
  archPath.addCurve(to: CGPoint(x: 114, y: 74), control1: CGPoint(x: 101, y: 42), control2: CGPoint(x: 114, y: 55))
  archPath.addLine(to: CGPoint(x: 114, y: 106))
  cg.addPath(archPath)
  cg.setStrokeColor(NSColor(srgbRed: 0x00 / 255.0, green: 0x56 / 255.0, blue: 0x2d / 255.0, alpha: 1.0).cgColor)
  cg.setLineWidth(22.0)
  cg.setLineCap(.round)
  cg.strokePath()

  cg.restoreGState()
  NSGraphicsContext.restoreGraphicsState()

  guard let pngData = rep.representation(using: .png, properties: [:]) else {
    fputs("Failed to encode PNG\\n", stderr)
    exit(1)
  }
  do {
    try pngData.write(to: URL(fileURLWithPath: outPath))
  } catch {
    fputs("Failed to write PNG: \\(error)\\n", stderr)
    exit(1)
  }
}

main()
`;

const launcherSwift = `import Cocoa
import Darwin
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  private let defaultRepoRoot = ${swiftString(repoRoot)}
  private var mainWindow: NSWindow?
  private var webView: WKWebView?
  private var activeDownloads = Set<WKDownload>()

  private var statusItem: NSStatusItem?
  private var statusMenuItem: NSMenuItem?
  private var showWindowMenuItem: NSMenuItem?
  private var reloadMenuItem: NSMenuItem?
  private var openBrowserMenuItem: NSMenuItem?
  private var copyMenuItem: NSMenuItem?

  private var serverProcess: Process?
  private var currentURL: URL?
  private var isTerminating = false
  private var hasStartedInitialServer = false
  private var pendingProjectPath: String?
  private var startupTimeoutWorkItem: DispatchWorkItem?
  private var signalSources: [DispatchSourceSignal] = []

  private let logQueue = DispatchQueue(label: "com.inleaf.workbench.log")
  private var logHandle: FileHandle?
  private var stdoutLineBuffer = ""
  private lazy var logFileURL: URL = {
    let logsDir = FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent("Library/Logs", isDirectory: true)
    try? FileManager.default.createDirectory(at: logsDir, withIntermediateDirectories: true)
    return logsDir.appendingPathComponent("inleaf.log")
  }()

  private func isHeadlessTest() -> Bool {
    ProcessInfo.processInfo.environment["INLEAF_NO_OPEN"] == "1"
  }

  private func repoRoot() -> String {
    if let envRepo = ProcessInfo.processInfo.environment["INLEAF_REPO"], !envRepo.isEmpty {
      return envRepo
    }
    return defaultRepoRoot
  }

  private func resolveNodePath() -> String? {
    var candidates: [String] = []
    if let envNode = ProcessInfo.processInfo.environment["INLEAF_NODE_PATH"], !envNode.isEmpty {
      candidates.append(envNode)
    }
    candidates.append(contentsOf: [
      "/opt/homebrew/bin/node",
      "/usr/local/bin/node",
      "/usr/bin/node",
    ])
    for candidate in candidates {
      if FileManager.default.isExecutableFile(atPath: candidate) {
        return candidate
      }
    }

    let probe = Process()
    probe.executableURL = URL(fileURLWithPath: "/bin/zsh")
    probe.arguments = ["-lc", "command -v node"]
    let pipe = Pipe()
    probe.standardOutput = pipe
    probe.standardError = FileHandle.nullDevice
    do {
      try probe.run()
      probe.waitUntilExit()
      if probe.terminationStatus == 0 {
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        let path = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let path, !path.isEmpty, FileManager.default.isExecutableFile(atPath: path) {
          return path
        }
      }
    } catch {}
    return nil
  }

  private func makeTemplateStatusIcon() -> NSImage {
    let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
      guard let cg = NSGraphicsContext.current?.cgContext else { return false }
      let scale: CGFloat = 14.0 / 128.0
      cg.saveGState()
      cg.translateBy(x: 2.0, y: 2.0)
      cg.scaleBy(x: scale, y: scale)

      let leafPath = CGMutablePath()
      leafPath.move(to: CGPoint(x: 16, y: 45))
      leafPath.addCurve(to: CGPoint(x: 51, y: 7), control1: CGPoint(x: 5, y: 21), control2: CGPoint(x: 25, y: 8))
      leafPath.addCurve(to: CGPoint(x: 23, y: 46), control1: CGPoint(x: 52, y: 30), control2: CGPoint(x: 42, y: 46))
      leafPath.addLine(to: CGPoint(x: 37, y: 22))
      leafPath.addCurve(to: CGPoint(x: 16, y: 45), control1: CGPoint(x: 27, y: 30), control2: CGPoint(x: 21, y: 38))
      leafPath.closeSubpath()
      cg.addPath(leafPath)
      cg.setFillColor(NSColor.labelColor.cgColor)
      cg.fillPath()

      let stemPath = CGPath(roundedRect: CGRect(x: 14, y: 55, width: 22, height: 62), cornerWidth: 11, cornerHeight: 11, transform: nil)
      cg.addPath(stemPath)
      cg.fillPath()

      let archPath = CGMutablePath()
      archPath.move(to: CGPoint(x: 52, y: 106))
      archPath.addLine(to: CGPoint(x: 52, y: 74))
      archPath.addCurve(to: CGPoint(x: 83, y: 42), control1: CGPoint(x: 52, y: 55), control2: CGPoint(x: 65, y: 42))
      archPath.addCurve(to: CGPoint(x: 114, y: 74), control1: CGPoint(x: 101, y: 42), control2: CGPoint(x: 114, y: 55))
      archPath.addLine(to: CGPoint(x: 114, y: 106))
      cg.addPath(archPath)
      cg.setStrokeColor(NSColor.labelColor.cgColor)
      cg.setLineWidth(22.0)
      cg.setLineCap(.round)
      cg.strokePath()
      cg.restoreGState()
      return true
    }
    image.isTemplate = true
    return image
  }

  private func splashHTML(title: String, detail: String, showRetry: Bool = false) -> String {
    let escapedTitle = title
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
    let escapedDetail = detail
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
    return """
    <!doctype html>
    <html lang="zh-CN">
    <head>
      <meta charset="utf-8">
      <style>
        :root { color-scheme: light dark; }
        body {
          margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
          background: #f7faf8; color: #19241d;
        }
        @media (prefers-color-scheme: dark) {
          body { background: #141916; color: #e7efe9; }
          .sub { color: #9db0a3 !important; }
          .card { background: #1c241f !important; border-color: #2b3830 !important; }
        }
        .card {
          text-align: center; padding: 36px 44px; border-radius: 16px;
          background: #ffffff; border: 1px solid #e1ebe4; max-width: 480px;
          box-shadow: 0 10px 30px rgba(0, 40, 20, 0.06);
        }
        svg { width: 48px; height: 48px; margin-bottom: 16px; }
        h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
        .sub { margin: 0; font-size: 13px; color: #54665b; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
      </style>
    </head>
    <body>
      <div class="card">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
          <path fill="#6ac52a" d="M16 45C5 21 25 8 51 7C52 30 42 46 23 46L37 22C27 30 21 38 16 45Z"/>
          <rect x="14" y="55" width="22" height="62" rx="11" fill="#00562d"/>
          <path d="M52 106V74C52 55 65 42 83 42S114 55 114 74V106" fill="none" stroke="#00562d" stroke-width="22" stroke-linecap="round"/>
        </svg>
        <h1>\\(escapedTitle)</h1>
        <p class="sub">\\(escapedDetail)\\(showRetry ? "\\n\\n可通过菜单栏「重启本地服务」或「查看运行日志」排查。" : "")</p>
      </div>
    </body>
    </html>
    """
  }

  private func setupWindow() {
    if isHeadlessTest() { return }

    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.preferences.javaScriptCanOpenWindowsAutomatically = true

    let screenFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    let width = min(1400, max(960, screenFrame.width - 60))
    let height = min(900, max(640, screenFrame.height - 60))
    let rect = NSRect(x: 0, y: 0, width: width, height: height)

    let window = NSWindow(
      contentRect: rect,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "inleaf"
    window.minSize = NSSize(width: 960, height: 640)
    window.isReleasedWhenClosed = false
    window.collectionBehavior = [.fullScreenPrimary]
    window.center()
    window.setFrameAutosaveName("InleafMainWindow")
    window.delegate = self

    let wv = WKWebView(frame: window.contentView?.bounds ?? rect, configuration: config)
    wv.autoresizingMask = [.width, .height]
    wv.navigationDelegate = self
    wv.uiDelegate = self
    if #available(macOS 13.3, *) {
      wv.isInspectable = true
    }

    window.contentView = wv
    wv.loadHTMLString(
      splashHTML(title: "正在启动 inleaf 工作台…", detail: "正在连接本地 LaTeX 编译服务与 ChatGPT 会话"),
      baseURL: nil
    )

    self.mainWindow = window
    self.webView = wv
    showMainWindow()
  }

  private func showMainWindow() {
    guard let window = mainWindow else { return }
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
  }

  private func setupMainMenu() {
    let mainMenu = NSMenu()

    // App menu
    let appMenuItem = NSMenuItem()
    mainMenu.addItem(appMenuItem)
    let appMenu = NSMenu()
    appMenuItem.submenu = appMenu

    appMenu.addItem(withTitle: "关于 inleaf", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())

    let openBrowserItem = NSMenuItem(title: "在浏览器中打开", action: #selector(openBrowserAction), keyEquivalent: "o")
    openBrowserItem.keyEquivalentModifierMask = [.command, .shift]
    openBrowserItem.target = self
    appMenu.addItem(openBrowserItem)

    let restartItem = NSMenuItem(title: "重启本地服务", action: #selector(restartServerAction), keyEquivalent: "r")
    restartItem.keyEquivalentModifierMask = [.command, .shift]
    restartItem.target = self
    appMenu.addItem(restartItem)

    let logsItem = NSMenuItem(title: "查看运行日志", action: #selector(openLogsAction), keyEquivalent: "")
    logsItem.target = self
    appMenu.addItem(logsItem)

    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "隐藏 inleaf", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    let hideOthers = NSMenuItem(title: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
    hideOthers.keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(hideOthers)
    appMenu.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())

    let quitItem = NSMenuItem(title: "退出 inleaf", action: #selector(quitAction), keyEquivalent: "q")
    quitItem.target = self
    appMenu.addItem(quitItem)

    // Edit menu (essential for Cmd+C/V/X/A/Z in WKWebView)
    let editMenuItem = NSMenuItem()
    mainMenu.addItem(editMenuItem)
    let editMenu = NSMenu(title: "编辑")
    editMenuItem.submenu = editMenu

    editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
    let redoItem = NSMenuItem(title: "重做", action: Selector(("redo:")), keyEquivalent: "z")
    redoItem.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(redoItem)
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

    // View menu
    let viewMenuItem = NSMenuItem()
    mainMenu.addItem(viewMenuItem)
    let viewMenu = NSMenu(title: "视图")
    viewMenuItem.submenu = viewMenu

    let reloadItem = NSMenuItem(title: "刷新页面", action: #selector(reloadPageAction), keyEquivalent: "r")
    reloadItem.target = self
    viewMenu.addItem(reloadItem)
    viewMenu.addItem(.separator())

    let zoomIn = NSMenuItem(title: "放大", action: #selector(zoomInAction), keyEquivalent: "=")
    zoomIn.target = self
    viewMenu.addItem(zoomIn)

    let zoomOut = NSMenuItem(title: "缩小", action: #selector(zoomOutAction), keyEquivalent: "-")
    zoomOut.target = self
    viewMenu.addItem(zoomOut)

    let zoomReset = NSMenuItem(title: "实际大小", action: #selector(zoomResetAction), keyEquivalent: "0")
    zoomReset.target = self
    viewMenu.addItem(zoomReset)

    viewMenu.addItem(.separator())
    let fullScreenItem = NSMenuItem(title: "进入全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
    fullScreenItem.keyEquivalentModifierMask = [.control, .command]
    viewMenu.addItem(fullScreenItem)

    // Window menu
    let windowMenuItem = NSMenuItem()
    mainMenu.addItem(windowMenuItem)
    let windowMenu = NSMenu(title: "窗口")
    windowMenuItem.submenu = windowMenu

    let showItem = NSMenuItem(title: "显示主窗口", action: #selector(showWindowAction), keyEquivalent: "1")
    showItem.target = self
    windowMenu.addItem(showItem)
    windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windowMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    windowMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

    NSApp.windowsMenu = windowMenu
    NSApp.mainMenu = mainMenu
  }

  private func setupStatusBar() {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    if let button = item.button {
      button.image = makeTemplateStatusIcon()
      button.toolTip = "inleaf 本地 LaTeX 工作台"
    }

    let menu = NSMenu()
    let status = NSMenuItem(title: "inleaf 正在启动…", action: nil, keyEquivalent: "")
    status.isEnabled = false
    menu.addItem(status)
    menu.addItem(.separator())

    let showItem = NSMenuItem(title: "显示主窗口", action: #selector(showWindowAction), keyEquivalent: "")
    showItem.target = self
    menu.addItem(showItem)

    let reloadItem = NSMenuItem(title: "刷新页面", action: #selector(reloadPageAction), keyEquivalent: "")
    reloadItem.target = self
    reloadItem.isEnabled = false
    menu.addItem(reloadItem)

    let openBrowserItem = NSMenuItem(title: "在浏览器中打开", action: #selector(openBrowserAction), keyEquivalent: "")
    openBrowserItem.target = self
    openBrowserItem.isEnabled = false
    menu.addItem(openBrowserItem)

    let copyItem = NSMenuItem(title: "复制本地地址", action: #selector(copyAddressAction), keyEquivalent: "")
    copyItem.target = self
    copyItem.isEnabled = false
    menu.addItem(copyItem)

    let restartItem = NSMenuItem(title: "重启本地服务", action: #selector(restartServerAction), keyEquivalent: "")
    restartItem.target = self
    menu.addItem(restartItem)

    let logsItem = NSMenuItem(title: "查看运行日志", action: #selector(openLogsAction), keyEquivalent: "")
    logsItem.target = self
    menu.addItem(logsItem)

    menu.addItem(.separator())
    let quitItem = NSMenuItem(title: "退出 inleaf", action: #selector(quitAction), keyEquivalent: "q")
    quitItem.target = self
    menu.addItem(quitItem)

    item.menu = menu
    self.statusItem = item
    self.statusMenuItem = status
    self.showWindowMenuItem = showItem
    self.reloadMenuItem = reloadItem
    self.openBrowserMenuItem = openBrowserItem
    self.copyMenuItem = copyItem
  }

  private func setupSignals() {
    for sig in [SIGINT, SIGTERM] {
      signal(sig, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
      source.setEventHandler {
        NSApp.terminate(nil)
      }
      source.resume()
      signalSources.append(source)
    }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    setupMainMenu()
    setupStatusBar()
    setupWindow()
    setupSignals()
    hasStartedInitialServer = true
    startServer(projectPath: pendingProjectPath)
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    showMainWindow()
    return true
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if isTerminating { return true }
    sender.orderOut(nil)
    return false
  }

  func application(_ sender: NSApplication, openFiles filenames: [String]) {
    var pickedFolder: String?
    for path in filenames {
      var isDir: ObjCBool = false
      if FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue {
        pickedFolder = path
        break
      }
    }
    sender.reply(toOpenOrPrint: .success)
    guard let pickedFolder else { return }
    pendingProjectPath = pickedFolder
    if hasStartedInitialServer {
      startServer(projectPath: pickedFolder)
      showMainWindow()
    }
  }

  func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
    let menu = NSMenu()
    if let url = currentURL {
      let hostLabel = url.host.map { "\\($0):\\(url.port ?? 4399)" } ?? url.absoluteString
      let status = NSMenuItem(title: "inleaf 运行中 (\\(hostLabel))", action: nil, keyEquivalent: "")
      status.isEnabled = false
      menu.addItem(status)
      menu.addItem(.separator())
    }
    let showItem = NSMenuItem(title: "显示主窗口", action: #selector(showWindowAction), keyEquivalent: "")
    showItem.target = self
    menu.addItem(showItem)

    let openBrowserItem = NSMenuItem(title: "在浏览器中打开", action: #selector(openBrowserAction), keyEquivalent: "")
    openBrowserItem.target = self
    openBrowserItem.isEnabled = currentURL != nil
    menu.addItem(openBrowserItem)

    let restartItem = NSMenuItem(title: "重启本地服务", action: #selector(restartServerAction), keyEquivalent: "")
    restartItem.target = self
    menu.addItem(restartItem)

    let logsItem = NSMenuItem(title: "查看运行日志", action: #selector(openLogsAction), keyEquivalent: "")
    logsItem.target = self
    menu.addItem(logsItem)
    return menu
  }

  func applicationWillTerminate(_ notification: Notification) {
    isTerminating = true
    startupTimeoutWorkItem?.cancel()
    stopServerSynchronously()
  }

  private func isAppURL(_ url: URL) -> Bool {
    guard let base = currentURL else { return false }
    return url.scheme == base.scheme && url.host == base.host && url.port == base.port
  }

  private func loadURLInWindow(_ url: URL) {
    if isHeadlessTest() { return }
    if mainWindow == nil { setupWindow() }
    webView?.load(URLRequest(url: url))
    showMainWindow()
  }

  private func updateStatusUI(runningURL: URL?) {
    if let url = runningURL {
      let hostLabel = url.host.map { "\\($0):\\(url.port ?? 4399)" } ?? url.absoluteString
      statusMenuItem?.title = "inleaf 运行中 (\\(hostLabel))"
      reloadMenuItem?.isEnabled = true
      openBrowserMenuItem?.isEnabled = true
      copyMenuItem?.isEnabled = true
    } else {
      statusMenuItem?.title = "inleaf 正在启动…"
      reloadMenuItem?.isEnabled = false
      openBrowserMenuItem?.isEnabled = false
      copyMenuItem?.isEnabled = false
    }
  }

  private func prepareLogFile() {
    logQueue.sync {
      try? logHandle?.close()
      logHandle = nil
      FileManager.default.createFile(atPath: logFileURL.path, contents: nil)
      logHandle = try? FileHandle(forWritingTo: logFileURL)
      stdoutLineBuffer = ""
    }
  }

  private func appendLog(_ data: Data) {
    logQueue.async { [weak self] in
      guard let self, let handle = self.logHandle, !data.isEmpty else { return }
      do {
        try handle.write(contentsOf: data)
      } catch {}
    }
  }

  private func stopServerSynchronously() {
    let proc = serverProcess
    serverProcess = nil
    currentURL = nil
    guard let proc else { return }

    if let outPipe = proc.standardOutput as? Pipe {
      outPipe.fileHandleForReading.readabilityHandler = nil
    }
    if let errPipe = proc.standardError as? Pipe {
      errPipe.fileHandleForReading.readabilityHandler = nil
    }

    if proc.isRunning {
      let pid = proc.processIdentifier
      proc.terminate()
      for _ in 0..<20 {
        if !proc.isRunning { break }
        usleep(100_000)
      }
      if proc.isRunning {
        kill(pid, SIGKILL)
      }
    }

    logQueue.sync {
      try? logHandle?.close()
      logHandle = nil
    }
  }

  private func readLogTail(maxLines: Int = 15) -> String {
    guard let text = try? String(contentsOf: logFileURL, encoding: .utf8) else {
      return ""
    }
    let lines = text.split(separator: "\\n", omittingEmptySubsequences: true)
    return lines.suffix(maxLines).joined(separator: "\\n")
  }

  private func showErrorAlert(title: String, detail: String) {
    if !isHeadlessTest(), let wv = webView {
      wv.loadHTMLString(splashHTML(title: title, detail: detail, showRetry: true), baseURL: nil)
      showMainWindow()
      return
    }
    NSApp.activate(ignoringOtherApps: true)
    let alert = NSAlert()
    alert.alertStyle = .critical
    alert.messageText = title
    let logTail = readLogTail()
    alert.informativeText = logTail.isEmpty ? detail : "\\(detail)\\n\\n日志末尾：\\n\\(logTail)"
    alert.addButton(withTitle: "查看日志")
    alert.addButton(withTitle: "退出")
    let response = alert.runModal()
    if response == .alertFirstButtonReturn {
      NSWorkspace.shared.open(logFileURL)
    }
    NSApp.terminate(nil)
  }

  private func startServer(projectPath: String?) {
    startupTimeoutWorkItem?.cancel()
    stopServerSynchronously()
    updateStatusUI(runningURL: nil)

    if !isHeadlessTest() {
      webView?.loadHTMLString(
        splashHTML(title: "正在启动 inleaf 工作台…", detail: "正在连接本地 LaTeX 编译服务与 ChatGPT 会话"),
        baseURL: nil
      )
    }

    let root = repoRoot()
    let entryScript = URL(fileURLWithPath: root).appendingPathComponent("chatgpt/web.mjs").path
    guard FileManager.default.fileExists(atPath: entryScript) else {
      showErrorAlert(title: "未找到 inleaf 入口文件", detail: "找不到 \\(entryScript)")
      return
    }
    guard let nodePath = resolveNodePath() else {
      showErrorAlert(title: "未找到 Node.js", detail: "请确认已安装 Node.js 22+（如 /opt/homebrew/bin/node）。")
      return
    }

    prepareLogFile()

    let process = Process()
    process.executableURL = URL(fileURLWithPath: nodePath)
    process.currentDirectoryURL = URL(fileURLWithPath: root)

    var args = [entryScript, "--auto-port"]
    if let projectPath, !projectPath.isEmpty {
      args.append(projectPath)
    }
    process.arguments = args

    var env = ProcessInfo.processInfo.environment
    let defaultPaths = [
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/Library/TeX/texbin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ]
    let existingPath = env["PATH"] ?? ""
    let mergedPaths = defaultPaths + existingPath.split(separator: ":").map(String.init)
    var seen = Set<String>()
    env["PATH"] = mergedPaths.filter { !$0.isEmpty && seen.insert($0).inserted }.joined(separator: ":")
    env["HOME"] = NSHomeDirectory()
    process.environment = env

    let stdoutPipe = Pipe()
    let stderrPipe = Pipe()
    process.standardOutput = stdoutPipe
    process.standardError = stderrPipe
    process.standardInput = FileHandle.nullDevice

    stdoutPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let data = handle.availableData
      if data.isEmpty {
        handle.readabilityHandler = nil
        return
      }
      self?.appendLog(data)
      guard let chunk = String(data: data, encoding: .utf8) else { return }
      self?.logQueue.async { [weak self] in
        guard let self else { return }
        self.stdoutLineBuffer += chunk
        while let range = self.stdoutLineBuffer.range(of: "\\n") {
          let line = String(self.stdoutLineBuffer[..<range.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
          self.stdoutLineBuffer.removeSubrange(..<range.upperBound)
          self.handleStdoutLine(line)
        }
        let remainder = self.stdoutLineBuffer.trimmingCharacters(in: .whitespacesAndNewlines)
        if remainder.hasPrefix("inleaf http://") {
          self.stdoutLineBuffer = ""
          self.handleStdoutLine(remainder)
        }
      }
    }

    stderrPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let data = handle.availableData
      if data.isEmpty {
        handle.readabilityHandler = nil
        return
      }
      self?.appendLog(data)
    }

    process.terminationHandler = { [weak self] proc in
      stdoutPipe.fileHandleForReading.readabilityHandler = nil
      stderrPipe.fileHandleForReading.readabilityHandler = nil
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        if self.serverProcess !== proc || self.isTerminating { return }
        self.startupTimeoutWorkItem?.cancel()
        if self.currentURL == nil {
          let logTail = self.readLogTail()
          let detail = logTail.isEmpty
            ? "本地服务意外退出（退出码：\\(proc.terminationStatus)）。"
            : "本地服务意外退出（退出码：\\(proc.terminationStatus)）。\\n\\n\\(logTail)"
          self.showErrorAlert(title: "启动 inleaf 失败", detail: detail)
        } else {
          self.currentURL = nil
          self.updateStatusUI(runningURL: nil)
          self.statusMenuItem?.title = "inleaf 已停止（点击重启）"
        }
      }
    }

    let timeoutItem = DispatchWorkItem { [weak self] in
      guard let self, self.currentURL == nil, !self.isTerminating else { return }
      self.stopServerSynchronously()
      self.showErrorAlert(title: "启动 inleaf 超时", detail: "本地服务在 20 秒内未返回可访问地址。")
    }
    startupTimeoutWorkItem = timeoutItem
    DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: timeoutItem)

    do {
      serverProcess = process
      try process.run()
    } catch {
      startupTimeoutWorkItem?.cancel()
      serverProcess = nil
      showErrorAlert(title: "无法启动 Node.js 进程", detail: error.localizedDescription)
    }
  }

  private func handleStdoutLine(_ line: String) {
    guard line.hasPrefix("inleaf ") else { return }
    let rawURL = String(line.dropFirst("inleaf ".count)).trimmingCharacters(in: .whitespacesAndNewlines)
    guard let url = URL(string: rawURL), url.scheme == "http" else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.startupTimeoutWorkItem?.cancel()
      self.currentURL = url
      self.updateStatusUI(runningURL: url)
      self.loadURLInWindow(url)
    }
  }

  // MARK: - WKNavigationDelegate

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    if navigationAction.shouldPerformDownload {
      decisionHandler(.download)
      return
    }
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    let scheme = url.scheme?.lowercased() ?? ""
    if scheme == "about" || scheme == "blob" || scheme == "data" {
      decisionHandler(.allow)
      return
    }
    if isAppURL(url) {
      decisionHandler(.allow)
      return
    }
    NSWorkspace.shared.open(url)
    decisionHandler(.cancel)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationResponse: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    if !navigationResponse.canShowMIMEType {
      decisionHandler(.download)
      return
    }
    if let http = navigationResponse.response as? HTTPURLResponse,
       let disposition = http.value(forHTTPHeaderField: "Content-Disposition"),
       disposition.lowercased().contains("attachment") {
      decisionHandler(.download)
      return
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    activeDownloads.insert(download)
    download.delegate = self
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    activeDownloads.insert(download)
    download.delegate = self
  }

  // MARK: - WKDownloadDelegate

  func download(
    _ download: WKDownload,
    decideDestinationUsing response: URLResponse,
    suggestedFilename: String,
    completionHandler: @escaping (URL?) -> Void
  ) {
    DispatchQueue.main.async { [weak self] in
      let panel = NSSavePanel()
      panel.canCreateDirectories = true
      panel.nameFieldStringValue = suggestedFilename.isEmpty ? "inleaf-export" : suggestedFilename
      panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
      let finish: (NSApplication.ModalResponse) -> Void = { resp in
        completionHandler(resp == .OK ? panel.url : nil)
      }
      if let win = self?.mainWindow, win.isVisible {
        panel.beginSheetModal(for: win, completionHandler: finish)
      } else {
        finish(panel.runModal())
      }
    }
  }

  func downloadDidFinish(_ download: WKDownload) {
    activeDownloads.remove(download)
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    activeDownloads.remove(download)
  }

  // MARK: - WKUIDelegate

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    guard let url = navigationAction.request.url else { return nil }
    if url.scheme?.lowercased() == "about" {
      return nil
    }
    if isAppURL(url) {
      webView.load(navigationAction.request)
    } else {
      NSWorkspace.shared.open(url)
    }
    return nil
  }

  func webView(
    _ webView: WKWebView,
    runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.canChooseFiles = !parameters.allowsDirectories
    let finish: (NSApplication.ModalResponse) -> Void = { resp in
      completionHandler(resp == .OK ? panel.urls : nil)
    }
    if let win = mainWindow, win.isVisible {
      panel.beginSheetModal(for: win, completionHandler: finish)
    } else {
      finish(panel.runModal())
    }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping () -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "inleaf"
    alert.informativeText = message
    alert.addButton(withTitle: "好")
    if let win = mainWindow, win.isVisible {
      alert.beginSheetModal(for: win) { _ in completionHandler() }
    } else {
      alert.runModal()
      completionHandler()
    }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "inleaf"
    alert.informativeText = message
    alert.addButton(withTitle: "确定")
    alert.addButton(withTitle: "取消")
    if let win = mainWindow, win.isVisible {
      alert.beginSheetModal(for: win) { resp in completionHandler(resp == .alertFirstButtonReturn) }
    } else {
      completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptTextInputPanelWithPrompt prompt: String,
    defaultText: String?,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (String?) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "inleaf"
    alert.informativeText = prompt
    alert.addButton(withTitle: "确定")
    alert.addButton(withTitle: "取消")
    let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    input.stringValue = defaultText ?? ""
    alert.accessoryView = input
    if let win = mainWindow, win.isVisible {
      alert.beginSheetModal(for: win) { resp in
        completionHandler(resp == .alertFirstButtonReturn ? input.stringValue : nil)
      }
    } else {
      let resp = alert.runModal()
      completionHandler(resp == .alertFirstButtonReturn ? input.stringValue : nil)
    }
  }

  // MARK: - Actions

  @objc private func showWindowAction() {
    showMainWindow()
  }

  @objc private func reloadPageAction() {
    if let url = currentURL, webView?.url == nil || webView?.url?.scheme == "about" {
      webView?.load(URLRequest(url: url))
    } else {
      webView?.reload(nil)
    }
  }

  @objc private func zoomInAction() {
    guard let wv = webView else { return }
    wv.pageZoom = min(2.0, wv.pageZoom + 0.1)
  }

  @objc private func zoomOutAction() {
    guard let wv = webView else { return }
    wv.pageZoom = max(0.6, wv.pageZoom - 0.1)
  }

  @objc private func zoomResetAction() {
    webView?.pageZoom = 1.0
  }

  @objc private func openBrowserAction() {
    guard let url = currentURL else { return }
    NSWorkspace.shared.open(url)
  }

  @objc private func copyAddressAction() {
    guard let url = currentURL else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(url.absoluteString, forType: .string)
  }

  @objc private func restartServerAction() {
    startServer(projectPath: pendingProjectPath)
  }

  @objc private func openLogsAction() {
    if !FileManager.default.fileExists(atPath: logFileURL.path) {
      FileManager.default.createFile(atPath: logFileURL.path, contents: nil)
    }
    NSWorkspace.shared.open(logFileURL)
  }

  @objc private func quitAction() {
    NSApp.terminate(nil)
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
`;

const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>inleaf</string>
  <key>CFBundleDisplayName</key>
  <string>inleaf</string>
  <key>CFBundleIdentifier</key>
  <string>com.inleaf.workbench</string>
  <key>CFBundleVersion</key>
  <string>${version}</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleExecutable</key>
  <string>inleaf</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSDesktopFolderUsageDescription</key>
  <string>inleaf 需要访问桌面文件夹以打开和编译你的论文项目。</string>
  <key>NSDocumentsFolderUsageDescription</key>
  <string>inleaf 需要访问文稿文件夹以打开和编译你的论文项目。</string>
  <key>NSDownloadsFolderUsageDescription</key>
  <string>inleaf 需要访问下载文件夹以导入论文资料与压缩包。</string>
  <key>NSAppleEventsUsageDescription</key>
  <string>inleaf 需要系统权限以弹出文件夹选择器和打开浏览器。</string>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key>
      <string>Folder</string>
      <key>CFBundleTypeRole</key>
      <string>Viewer</string>
      <key>LSItemContentTypes</key>
      <array>
        <string>public.folder</string>
      </array>
    </dict>
  </array>
</dict>
</plist>
`;

const { stdout: sdkStdout } = await execFile('xcrun', ['--show-sdk-path']);
const sdkPath = sdkStdout.trim();
const swiftTarget = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx12.0`;
const swiftBaseArgs = ['-swift-version', '5', '-sdk', sdkPath, '-target', swiftTarget, '-framework', 'Cocoa'];

const workDir = await mkdtemp(join(tmpdir(), 'inleaf-macos-app-'));
try {
  const contentsDir = join(outPath, 'Contents');
  const macosDir = join(contentsDir, 'MacOS');
  const resourcesDir = join(contentsDir, 'Resources');
  await rm(outPath, { recursive: true, force: true });
  await mkdir(macosDir, { recursive: true });
  await mkdir(resourcesDir, { recursive: true });

  // 1. Build 1024x1024 icon PNG via Swift CoreGraphics, then convert to .icns
  const iconSwiftPath = join(workDir, 'icon-gen.swift');
  const iconBinPath = join(workDir, 'icon-gen');
  const masterPngPath = join(workDir, 'icon_1024.png');
  const iconsetDir = join(workDir, 'AppIcon.iconset');
  await mkdir(iconsetDir, { recursive: true });
  await writeFile(iconSwiftPath, iconGeneratorSwift, 'utf8');
  await execFile('swiftc', [...swiftBaseArgs, iconSwiftPath, '-o', iconBinPath]);
  await execFile(iconBinPath, [masterPngPath]);

  const iconSizes = [
    ['icon_16x16.png', 16],
    ['icon_16x16@2x.png', 32],
    ['icon_32x32.png', 32],
    ['icon_32x32@2x.png', 64],
    ['icon_128x128.png', 128],
    ['icon_128x128@2x.png', 256],
    ['icon_256x256.png', 256],
    ['icon_256x256@2x.png', 512],
    ['icon_512x512.png', 512],
    ['icon_512x512@2x.png', 1024],
  ];
  for (const [name, px] of iconSizes) {
    await execFile('sips', ['-z', String(px), String(px), masterPngPath, '--out', join(iconsetDir, name)]);
  }
  await execFile('iconutil', ['-c', 'icns', iconsetDir, '-o', join(resourcesDir, 'AppIcon.icns')]);

  // 2. Compile native macOS launcher binary
  const launcherSwiftPath = join(workDir, 'launcher.swift');
  const launcherBinPath = join(macosDir, 'inleaf');
  await writeFile(launcherSwiftPath, launcherSwift, 'utf8');
  await execFile('swiftc', [...swiftBaseArgs, '-framework', 'WebKit', '-O', launcherSwiftPath, '-o', launcherBinPath]);
  await chmod(launcherBinPath, 0o755);

  // 3. Write Info.plist & ad-hoc codesign
  await writeFile(join(contentsDir, 'Info.plist'), infoPlist, 'utf8');
  await execFile('codesign', ['--force', '--deep', '--sign', '-', outPath]);
  await execFile('touch', [outPath]);
  console.log(`已生成 macOS 应用：${outPath}`);
} finally {
  await rm(workDir, { recursive: true, force: true });
}
