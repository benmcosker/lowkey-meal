import Observation
import SwiftUI
import UIKit
import WebKit

/// One colour in light and dark, read from the system appearance.
nonisolated private func dynamic(light: UInt32, dark: UInt32) -> Color {
    Color(UIColor { traits in
        let hex = traits.userInterfaceStyle == .dark ? dark : light
        return UIColor(
            red: CGFloat((hex >> 16) & 0xff) / 255,
            green: CGFloat((hex >> 8) & 0xff) / 255,
            blue: CGFloat(hex & 0xff) / 255,
            alpha: 1
        )
    })
}

/// Trivet's palette, light and dark, matching src/theme/theme.ts. Nonisolated so
/// the Canvas that draws the mark can read them.
nonisolated private let paper = dynamic(light: 0xf7f4ed, dark: 0x14110d)
nonisolated private let ink = dynamic(light: 0x1a1815, dark: 0xf4efe4)
nonisolated private let softInk = dynamic(light: 0x2c2820, dark: 0xe9e3d6)
nonisolated private let green = dynamic(light: 0x0e6660, dark: 0x2fb5a6)
nonisolated private let clay = dynamic(light: 0xb04510, dark: 0xef6f2e)
nonisolated private let muted = dynamic(light: 0x4a453c, dark: 0xcfc7b6)
nonisolated private let rule = dynamic(light: 0xcfc6b2, dark: 0x403830)

/// The hosts that stay inside the app. Must match WKAppBoundDomains in
/// ios/TrivetBox/Info.plist: a navigation to any other host fails in the web
/// view, so those go to Safari instead.
private let trivetHosts: Set<String> = [
    "trivetbox.com", "www.trivetbox.com",
    "lowkeymeal.com", "www.lowkeymeal.com",
]

/// What the web view and the screen around it share.
@Observable
final class WebState {
    let home: URL
    /// The no-connection screen is showing.
    var showOffline = false
    /// No page has appeared yet: the opening screen covers the web view.
    var isOpening = true
    /// A page has loaded since launch. After that a failed load leaves the
    /// page on screen, as Safari would, instead of covering it.
    @ObservationIgnored var hasLoaded = false
    @ObservationIgnored weak var webView: WKWebView?
    /// A share has been sent to the upload page, which is loading.
    @ObservationIgnored var deliveringShare = false
    /// The upload page has loaded for a share it asks for itself (anything
    /// but a link). It is not opened again until the app next comes forward,
    /// so a page that never asks cannot be reloaded over and over.
    @ObservationIgnored var offeredShare = false
    /// A trivetbox.com link tapped elsewhere (Universal Links) that arrived
    /// before the web view existed: it opens instead of the home page.
    @ObservationIgnored var pendingLink: URL?
    /// The last link opened, and when: SwiftUI can hand the same tap over
    /// twice, once as a URL and once as a browsing activity.
    @ObservationIgnored private var lastLink: (url: URL, at: Date)?

    init(home: URL) { self.home = home }

    /// The first page the web view loads: a tapped link if one is waiting,
    /// otherwise home.
    func firstPage() -> URL {
        defer { pendingLink = nil }
        return pendingLink ?? home
    }

    /// Open a trivetbox.com link tapped in Mail, Messages or anywhere else,
    /// which iOS hands to the app instead of Safari (Universal Links; the
    /// site's side is src/app/.well-known/apple-app-site-association). Only
    /// Trivet's own https pages; anything else is ignored.
    func open(_ url: URL) {
        guard url.scheme?.lowercased() == "https",
              trivetHosts.contains(url.host?.lowercased() ?? "") else { return }
        if let last = lastLink, last.url == url, Date().timeIntervalSince(last.at) < 2 { return }
        lastLink = (url, Date())
        showOffline = false
        if let webView {
            webView.load(URLRequest(url: url))
        } else {
            pendingLink = url
        }
    }

    func retry() {
        showOffline = false
        webView?.load(URLRequest(url: home))
    }

    /// Pages where a waiting share would interrupt somebody mid-sign-in. The
    /// share waits; the app tries again when it next comes forward.
    private static let signInPaths: Set<String> = [
        "/sign-in", "/sign-up", "/forgot-password", "/reset-password",
    ]

    /// Open a share on the upload page, which reads it on arrival. Called
    /// when the app comes forward and after each page loads. If the person is
    /// signed out, the site sends them to sign in and the share keeps waiting.
    func deliverPendingShare() {
        guard let webView, !deliveringShare, !offeredShare, let item = PendingShare.item() else { return }
        if Self.signInPaths.contains(webView.url?.path ?? "") { return }
        deliveringShare = true
        webView.load(URLRequest(url: PendingShare.uploadURL(for: item, home: home)))
    }

    /// The app came forward: try a waiting share again, even one the page
    /// was offered before.
    func cameForward() {
        offeredShare = false
        deliverPendingShare()
    }

    /// A page finished loading. A link is done once the upload page has it in
    /// its address; anything else once the page says it has taken it
    /// (`ShareBridge`).
    func pageLoaded(_ url: URL?) {
        if deliveringShare {
            deliveringShare = false
            if url?.path == "/upload" {
                if let item = PendingShare.item(), item.needsBridge {
                    offeredShare = true
                } else {
                    PendingShare.clear()
                }
                return
            }
        }
        deliverPendingShare()
    }
}

/// The whole app: trivetbox.com, full screen. The site does everything; this
/// gives it a home-screen icon, keeps the family signed in, and says plainly
/// when there is no connection to open it with.
struct ContentView: View {
    @State private var state = WebState(home: URL(string: "https://lowkeymeal.com")!)
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            TrivetWebView(state: state)
            if state.isOpening && !state.showOffline {
                OpeningView(retry: state.retry)
                    .transition(.opacity)
                    // Kept above the web view while it fades out. Without
                    // this, SwiftUI drops a view that is leaving a ZStack
                    // behind its siblings, and the fade happens out of sight.
                    .zIndex(1)
            }
            if state.showOffline {
                NoConnectionView(retry: state.retry)
            }
        }
        .background(paper.ignoresSafeArea())
        // Back from sharing a recipe to Trivet: open it on the upload page.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { state.cameForward() }
        }
        // A trivetbox.com link tapped in another app: an invite, a password
        // reset, a recipe someone sent. SwiftUI may deliver it either way, so
        // both are handled and `open` ignores the second.
        .onOpenURL { state.open($0) }
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
            if let url = activity.webpageURL { state.open(url) }
        }
    }
}

struct TrivetWebView: UIViewRepresentable {
    let state: WebState

    func makeCoordinator() -> Coordinator { Coordinator(state: state) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default() // stay signed in between launches
        config.limitsNavigationsToAppBoundDomains = true // service workers need it
        // Tells the site this is the app, so its front page - which explains
        // what Trivet is - is skipped for people who already have the app
        // (`isTrivetApp` in src/lib/site.ts). "Mobile/15E148" is WebKit's own
        // default here, kept so the site still sees a phone.
        config.applicationNameForUserAgent = "Mobile/15E148 TrivetApp"
        // How the upload page takes screenshots' words, photos and PDFs from
        // the share sheet. Answers Trivet's own pages only.
        config.userContentController.addScriptMessageHandler(
            ShareBridge(allowedHosts: trivetHosts) { [weak state] in state?.offeredShare = false },
            contentWorld: .page,
            name: ShareBridge.name
        )
        // The Print buttons: window.print() does nothing in a web view, so the
        // page asks here to open the iPhone's print sheet (src/lib/print-page.ts).
        config.userContentController.add(
            PrintBridge(allowedHosts: trivetHosts) { [weak state] in state?.webView },
            contentWorld: .page,
            name: PrintBridge.name
        )
        // Cooking timers: the page asks here to schedule a notification, so a
        // timer rings with the phone locked (src/lib/timer-bridge.ts).
        config.userContentController.add(
            TimerBridge(allowedHosts: trivetHosts),
            contentWorld: .page,
            name: TimerBridge.name
        )
        // The upload page's "Scan a card" button: the page asks here to open the
        // document scanner, which leaves its pages like a share and brings the
        // upload page forward to read them (src/lib/scan-bridge.ts).
        config.userContentController.addScriptMessageHandler(
            ScanBridge(allowedHosts: trivetHosts) { [weak state] in state?.cameForward() },
            contentWorld: .page,
            name: ScanBridge.name
        )
        // The upload page's "From a video": the page asks here to pick a video,
        // which is read on the phone and shown for the person to correct; what
        // they approve is left like a share and the upload page comes forward
        // to read it (src/lib/video-bridge.ts).
        config.userContentController.addScriptMessageHandler(
            VideoBridge(allowedHosts: trivetHosts) { [weak state] in state?.cameForward() },
            contentWorld: .page,
            name: VideoBridge.name
        )
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true // swipe back
        state.webView = webView
        webView.load(URLRequest(url: state.firstPage()))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
        let state: WebState
        /// Where each download in progress is being written.
        private var downloads: [ObjectIdentifier: URL] = [:]

        init(state: WebState) { self.state = state }

        /// Trivet's own pages stay in the app. A page on any other site opens
        /// in Safari, and links like sms: and mailto: (Text it, an invite
        /// email) go to the app that handles them.
        func webView(
            _ webView: WKWebView,
            decidePolicyFor action: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = action.request.url, let scheme = url.scheme?.lowercased() else {
                decisionHandler(.allow)
                return
            }
            switch scheme {
            case "http", "https":
                let host = url.host?.lowercased() ?? ""
                let mainFrame = action.targetFrame?.isMainFrame ?? true
                if !trivetHosts.contains(host) && mainFrame {
                    UIApplication.shared.open(url)
                    decisionHandler(.cancel)
                } else if action.shouldPerformDownload {
                    // A link marked `download` (Download your recipes).
                    decisionHandler(.download)
                } else {
                    decisionHandler(.allow)
                }
            case "about", "blob", "data":
                decisionHandler(.allow)
            default:
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
            }
        }

        /// Links that open a new tab (a recipe's original card) go to Safari
        /// rather than nowhere.
        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                UIApplication.shared.open(url)
            }
            return nil
        }

        /// A response the site sends as a file to save, rather than a page to
        /// show: the recipe download. Without this the web view would show
        /// the file in place, with no way back but a swipe.
        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationResponse: WKNavigationResponse,
            decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
        ) {
            let disposition = (navigationResponse.response as? HTTPURLResponse)?
                .value(forHTTPHeaderField: "Content-Disposition")?
                .lowercased() ?? ""
            decisionHandler(disposition.hasPrefix("attachment") ? .download : .allow)
        }

        func webView(
            _ webView: WKWebView,
            navigationAction: WKNavigationAction,
            didBecome download: WKDownload
        ) {
            download.delegate = self
        }

        func webView(
            _ webView: WKWebView,
            navigationResponse: WKNavigationResponse,
            didBecome download: WKDownload
        ) {
            download.delegate = self
        }

        /// Written to a fresh temporary folder under the name the site gave
        /// it, then handed to the share sheet, where Save to Files, AirDrop
        /// and Mail are.
        func download(
            _ download: WKDownload,
            decideDestinationUsing response: URLResponse,
            suggestedFilename: String,
            completionHandler: @escaping (URL?) -> Void
        ) {
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent(UUID().uuidString, isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            } catch {
                completionHandler(nil)
                return
            }
            let file = folder.appendingPathComponent(suggestedFilename)
            downloads[ObjectIdentifier(download)] = file
            completionHandler(file)
        }

        func downloadDidFinish(_ download: WKDownload) {
            guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
            share(file)
        }

        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
            downloads.removeValue(forKey: ObjectIdentifier(download))
        }

        private func share(_ file: URL) {
            guard let webView = state.webView,
                  var top = webView.window?.rootViewController else { return }
            while let presented = top.presentedViewController { top = presented }
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            // On iPad the sheet is a popover and needs somewhere to point.
            if let popover = sheet.popoverPresentationController {
                popover.sourceView = webView
                popover.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            top.present(sheet, animated: true)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            if state.isOpening {
                // The first page fades in over the opening screen. A beat
                // first: "finished" means the page has loaded, not that it
                // has been drawn, and fading to a half-painted page reads as
                // a jump.
                let state = state
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    withAnimation(.easeOut(duration: 0.35)) { state.isOpening = false }
                }
            }
            state.hasLoaded = true
            state.showOffline = false
            state.pageLoaded(webView.url)
        }

        func webView(
            _ webView: WKWebView,
            didFailProvisionalNavigation navigation: WKNavigation!,
            withError error: Error
        ) {
            showOfflineIfNeeded(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            showOfflineIfNeeded(error)
        }

        /// Only a launch that never reached the site gets the screen, and only
        /// for a network failure. A cancelled load, or one handed to Safari,
        /// fails too, and must not look like a lost connection.
        private func showOfflineIfNeeded(_ error: Error) {
            let error = error as NSError
            // A share whose page failed tries again later. A cancelled load is
            // not a failure: it is usually the home page giving way to it.
            if error.code != NSURLErrorCancelled { state.deliveringShare = false }
            guard !state.hasLoaded, error.domain == NSURLErrorDomain,
                  Self.offlineCodes.contains(error.code) else { return }
            state.showOffline = true
        }

        private static let offlineCodes: Set<Int> = [
            NSURLErrorNotConnectedToInternet,
            NSURLErrorNetworkConnectionLost,
            NSURLErrorCannotFindHost,
            NSURLErrorCannotConnectToHost,
            NSURLErrorDNSLookupFailed,
            NSURLErrorTimedOut,
            NSURLErrorInternationalRoamingOff,
            NSURLErrorDataNotAllowed,
        ]
    }
}

/// From the launch screen to the first page. Drawn in
/// design_handoff_trivet_loading/ (states 2 and 3).
///
/// The mark sits exactly where the launch screen put it, so the app seems to
/// wake up rather than change screens: its key lifts a little over the pan and
/// settles again, a slow pulse.
/// After a second, *Opening your kitchen* fades in beneath; after eight,
/// it says the connection is slow and offers Try again. A lost connection is
/// still NoConnectionView's. With Reduce Motion on, the mark stays still.
struct OpeningView: View {
    let retry: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var simmering = false
    @State private var showLine = false
    @State private var slow = false
    /// Restarts the timers when Try again is pressed.
    @State private var attempt = 0

    var body: some View {
        ZStack {
            paper
            // 72 points square, the launch image's size, so the pan stays put.
            LowkeyMark(drawsKey: false)
                .frame(width: 72, height: 72)
                .overlay {
                    LowkeyMark(drawsPan: false)
                        .offset(y: simmering ? -2 : 0)
                        .opacity(simmering ? 0.55 : 1)
                }
                .overlay(alignment: .top) {
                    VStack(spacing: 18) {
                        Text(slow ? "Still opening. The connection is slow." : "Opening your kitchen")
                            .font(.system(size: 17, weight: .light, design: .serif))
                            .italic()
                            .foregroundStyle(muted)
                            .multilineTextAlignment(.center)
                        if slow {
                            Button {
                                attempt += 1
                                retry()
                            } label: {
                                Text("Try again")
                                    .textCase(.uppercase)
                                    .font(.system(size: 12, weight: .bold))
                                    .tracking(1.8)
                                    .foregroundStyle(ink)
                                    .padding(.horizontal, 18)
                                    .frame(minHeight: 44)
                                    .overlay(Rectangle().stroke(rule, lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .frame(width: 300)
                    .fixedSize(horizontal: false, vertical: true)
                    .offset(y: 72 + 18)
                    .opacity(showLine ? 1 : 0)
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Opening Lowkey Meal")
        }
        // Centred on the whole screen, as the launch screen centres its image.
        .ignoresSafeArea()
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) {
                simmering = true
            }
        }
        .task(id: attempt) {
            slow = false
            try? await Task.sleep(for: .seconds(1.2))
            withAnimation(.easeOut(duration: 0.4)) { showLine = true }
            try? await Task.sleep(for: .seconds(6.8))
            withAnimation(.easeOut(duration: 0.3)) { slow = true }
        }
    }
}

/// Launch with no connection, before the site has ever loaded. Drawn from
/// design_handoff_trivet_offline/04. Until the offline shopping list ships,
/// the copy only says what is true today: the app needs a connection to open.
struct NoConnectionView: View {
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            LowkeyMark()
                .frame(width: 56, height: 56)
                .accessibilityLabel("Lowkey Meal")
            Text("No connection yet")
                .font(.system(size: 40, design: .serif))
                .foregroundStyle(ink)
                .padding(.top, 28)
            Rectangle()
                .fill(ink)
                .frame(height: 1)
                .padding(.top, 18)
            Text("Lowkey Meal needs a connection to open. Check your signal or Wi-Fi, then try again.")
                .font(.system(size: 18, design: .serif))
                .foregroundStyle(softInk)
                .lineSpacing(4)
                .padding(.top, 18)
            Button(action: retry) {
                Text("Try again")
                    .textCase(.uppercase)
                    .font(.system(size: 12, weight: .bold))
                    .tracking(1.8)
                    .foregroundStyle(paper)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(ink)
            }
            .buttonStyle(.plain)
            .padding(.top, 32)
        }
        .padding(.horizontal, 32)
        .frame(maxWidth: 560, maxHeight: .infinity)
        .frame(maxWidth: .infinity)
        .background(paper.ignoresSafeArea())
    }
}

/// Lowkey Meal's mark, Laura's pan and key, from public/brand/mark.svg
/// (mark-dark.svg in dark mode). Copied into the share extension's
/// ShareViewController.swift, which cannot use the app's code: change both.
///
/// Drawn as the launch screen's LaunchMark image draws it: 172/216 of the
/// frame wide and centred, so the opening screen takes over from the launch
/// screen without a jump. The paths are the SVG's own, in its 81.4 x 41.05
/// viewBox; if the mark changes, redraw them and the LaunchMark and AppIcon
/// PNGs together.
struct LowkeyMark: View {
    /// Turn one half off to let the caller draw it, so it can move.
    var drawsPan = true
    var drawsKey = true

    var body: some View {
        // Plain copies for the drawing closure, which runs off the main actor.
        let pan = drawsPan
        let key = drawsKey
        Canvas { context, size in
            let side = min(size.width, size.height)
            let scale = side * 172 / 216 / markSize.width
            let place = CGAffineTransform(
                translationX: (size.width - markSize.width * scale) / 2,
                y: (size.height - markSize.height * scale) / 2
            ).scaledBy(x: scale, y: scale)
            if pan { context.fill(markPan.applying(place), with: .color(green)) }
            if key { context.fill(markKey.applying(place), with: .color(markOrange)) }
        }
    }
}

nonisolated private let markSize = CGSize(width: 81.4, height: 41.05)
/// The key is the same orange in light and dark, as in mark-dark.svg.
nonisolated private let markOrange = dynamic(light: 0xef6f2e, dark: 0xef6f2e)

nonisolated private let markPan: Path = {
    var path = Path()
    path.move(to: CGPoint(x: 71.93, y: 40.83))
    path.addLine(to: CGPoint(x: 31.26, y: 30.7))
    path.addCurve(to: CGPoint(x: 26.78, y: 23.82), control1: CGPoint(x: 28.14, y: 29.93), control2: CGPoint(x: 26, y: 27.02))
    path.addLine(to: CGPoint(x: 28.12, y: 18.36))
    path.addLine(to: CGPoint(x: 2.07, y: 11.14))
    path.addCurve(to: CGPoint(x: 0.18, y: 9.35), control1: CGPoint(x: 1.11, y: 10.87), control2: CGPoint(x: 0.45, y: 10.12))
    path.addCurve(to: CGPoint(x: 0.54, y: 6.62), control1: CGPoint(x: -0.16, y: 8.4), control2: CGPoint(x: -0.01, y: 7.45))
    path.addCurve(to: CGPoint(x: 3.83, y: 5.47), control1: CGPoint(x: 1.22, y: 5.59), control2: CGPoint(x: 2.55, y: 5.01))
    path.addLine(to: CGPoint(x: 28.95, y: 14.46))
    path.addLine(to: CGPoint(x: 81.4, y: 27.55))
    path.addLine(to: CGPoint(x: 79.18, y: 36.56))
    path.addCurve(to: CGPoint(x: 71.93, y: 40.83), control1: CGPoint(x: 78.37, y: 39.81), control2: CGPoint(x: 75.17, y: 41.74))
    path.closeSubpath()
    return path
}()

/// Two subpaths: the key, and the hole in its bow.
nonisolated private let markKey: Path = {
    var path = Path()
    path.move(to: CGPoint(x: 47.29, y: 5.5))
    path.addLine(to: CGPoint(x: 47.59, y: 6.76))
    path.addLine(to: CGPoint(x: 49.35, y: 6.41))
    path.addCurve(to: CGPoint(x: 49.03, y: 4.14), control1: CGPoint(x: 49.28, y: 5.6), control2: CGPoint(x: 48.97, y: 4.87))
    path.addCurve(to: CGPoint(x: 50.92, y: 3.53), control1: CGPoint(x: 49.07, y: 3.61), control2: CGPoint(x: 50.57, y: 3.32))
    path.addCurve(to: CGPoint(x: 51.3, y: 4.17), control1: CGPoint(x: 51.12, y: 3.66), control2: CGPoint(x: 51.25, y: 3.89))
    path.addLine(to: CGPoint(x: 52, y: 7.77))
    path.addLine(to: CGPoint(x: 63.16, y: 5.58))
    path.addCurve(to: CGPoint(x: 67.45, y: 0.19), control1: CGPoint(x: 63.15, y: 3.07), control2: CGPoint(x: 65.12, y: 0.77))
    path.addCurve(to: CGPoint(x: 73.02, y: 1.65), control1: CGPoint(x: 69.52, y: -0.32), control2: CGPoint(x: 71.53, y: 0.22))
    path.addCurve(to: CGPoint(x: 74.27, y: 8.13), control1: CGPoint(x: 74.75, y: 3.31), control2: CGPoint(x: 75.24, y: 5.9))
    path.addCurve(to: CGPoint(x: 68.85, y: 11.6), control1: CGPoint(x: 73.38, y: 10.18), control2: CGPoint(x: 71.21, y: 11.66))
    path.addCurve(to: CGPoint(x: 67.05, y: 11.3), control1: CGPoint(x: 68.17, y: 11.58), control2: CGPoint(x: 67.63, y: 11.54))
    path.addCurve(to: CGPoint(x: 63.7, y: 8.16), control1: CGPoint(x: 65.58, y: 10.7), control2: CGPoint(x: 64.36, y: 9.74))
    path.addLine(to: CGPoint(x: 45.64, y: 11.69))
    path.addCurve(to: CGPoint(x: 44.08, y: 11.18), control1: CGPoint(x: 44.95, y: 11.82), control2: CGPoint(x: 44.43, y: 11.71))
    path.addCurve(to: CGPoint(x: 44.16, y: 9.53), control1: CGPoint(x: 43.74, y: 10.68), control2: CGPoint(x: 43.65, y: 10.01))
    path.addCurve(to: CGPoint(x: 45.6, y: 8.97), control1: CGPoint(x: 44.53, y: 9.17), control2: CGPoint(x: 45.01, y: 9.05))
    path.addLine(to: CGPoint(x: 45.1, y: 6.18))
    path.addCurve(to: CGPoint(x: 45.2, y: 5.35), control1: CGPoint(x: 45.05, y: 5.89), control2: CGPoint(x: 44.99, y: 5.62))
    path.addCurve(to: CGPoint(x: 47.29, y: 5.5), control1: CGPoint(x: 45.41, y: 5.08), control2: CGPoint(x: 47.07, y: 4.58))
    path.closeSubpath()
    path.move(to: CGPoint(x: 70.9, y: 8.34))
    path.addCurve(to: CGPoint(x: 72.09, y: 5.19), control1: CGPoint(x: 71.88, y: 7.57), control2: CGPoint(x: 72.32, y: 6.38))
    path.addCurve(to: CGPoint(x: 70.12, y: 2.83), control1: CGPoint(x: 71.91, y: 4.21), control2: CGPoint(x: 71.2, y: 3.22))
    path.addCurve(to: CGPoint(x: 65.97, y: 4.7), control1: CGPoint(x: 68.41, y: 2.2), control2: CGPoint(x: 66.63, y: 2.98))
    path.addCurve(to: CGPoint(x: 68.47, y: 8.98), control1: CGPoint(x: 65.27, y: 6.52), control2: CGPoint(x: 66.46, y: 8.66))
    path.addCurve(to: CGPoint(x: 70.9, y: 8.34), control1: CGPoint(x: 69.29, y: 9.11), control2: CGPoint(x: 70.25, y: 8.85))
    path.closeSubpath()
    return path
}()

#Preview("Opening") {
    OpeningView(retry: {})
}

#Preview("No connection") {
    NoConnectionView(retry: {})
}
