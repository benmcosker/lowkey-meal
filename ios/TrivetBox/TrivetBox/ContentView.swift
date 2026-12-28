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
                // Down to the glass, so a page scrolls behind the home
                // indicator instead of being cut off above an empty strip.
                // The web view insets its own scrolling by the same amount, so
                // the end of a page still clears the indicator. The keyboard
                // is a separate region and still pushes the page up.
                .ignoresSafeArea(.container, edges: .bottom)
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
/// screen without a jump. The paths are the SVG's own, in its 56.53 x 28.76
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
            if key {
                let shape = markKey.applying(place)
                context.fill(shape, with: .color(markOrange))
                // The SVG's key carries a half-unit stroke of its own colour.
                context.stroke(
                    shape,
                    with: .color(markOrange),
                    style: StrokeStyle(lineWidth: 0.5 * scale, lineJoin: .miter, miterLimit: 10)
                )
            }
        }
    }
}

nonisolated private let markSize = CGSize(width: 56.53, height: 28.76)
/// The key is the same orange in light and dark, as in mark-dark.svg.
nonisolated private let markOrange = dynamic(light: 0xef6f2e, dark: 0xef6f2e)

nonisolated private let markPan: Path = {
    var path = Path()
    path.move(to: CGPoint(x: 49.95, y: 28.6))
    path.addLine(to: CGPoint(x: 21.71, y: 21.57))
    path.addCurve(to: CGPoint(x: 18.6, y: 16.79), control1: CGPoint(x: 19.54, y: 21.03), control2: CGPoint(x: 18.05, y: 19.01))
    path.addLine(to: CGPoint(x: 19.53, y: 13))
    path.addLine(to: CGPoint(x: 1.44, y: 7.99))
    path.addCurve(to: CGPoint(x: 0.12, y: 6.74), control1: CGPoint(x: 0.77, y: 7.8), control2: CGPoint(x: 0.31, y: 7.27))
    path.addCurve(to: CGPoint(x: 0.38, y: 4.85), control1: CGPoint(x: -0.11, y: 6.08), control2: CGPoint(x: -0.01, y: 5.42))
    path.addCurve(to: CGPoint(x: 2.66, y: 4.05), control1: CGPoint(x: 0.85, y: 4.13), control2: CGPoint(x: 1.77, y: 3.73))
    path.addLine(to: CGPoint(x: 20.1, y: 10.29))
    path.addLine(to: CGPoint(x: 56.53, y: 19.38))
    path.addLine(to: CGPoint(x: 54.98, y: 25.64))
    path.addCurve(to: CGPoint(x: 49.95, y: 28.6), control1: CGPoint(x: 54.42, y: 27.9), control2: CGPoint(x: 52.2, y: 29.23))
    path.closeSubpath()
    return path
}()

/// Two subpaths: the key, and the hole in its bow. The SVG also strokes the
/// key at half a unit, so `LowkeyMark` does the same.
nonisolated private let markKey: Path = {
    var path = Path()
    path.move(to: CGPoint(x: 32.84, y: 3.07))
    path.addLine(to: CGPoint(x: 33.05, y: 4.94))
    path.addLine(to: CGPoint(x: 34.27, y: 4.7))
    path.addCurve(to: CGPoint(x: 33.9, y: 1.64), control1: CGPoint(x: 34.22, y: 4.14), control2: CGPoint(x: 33.86, y: 2.15))
    path.addCurve(to: CGPoint(x: 35.21, y: 1.22), control1: CGPoint(x: 33.93, y: 1.27), control2: CGPoint(x: 34.97, y: 1.07))
    path.addCurve(to: CGPoint(x: 35.48, y: 1.66), control1: CGPoint(x: 35.35, y: 1.3), control2: CGPoint(x: 35.44, y: 1.46))
    path.addLine(to: CGPoint(x: 36.11, y: 5.64))
    path.addLine(to: CGPoint(x: 43.86, y: 4.13))
    path.addCurve(to: CGPoint(x: 46.84, y: 0.38), control1: CGPoint(x: 43.86, y: 2.38), control2: CGPoint(x: 45.22, y: 0.79))
    path.addCurve(to: CGPoint(x: 50.71, y: 1.4), control1: CGPoint(x: 48.28, y: 0.02), control2: CGPoint(x: 49.67, y: 0.4))
    path.addCurve(to: CGPoint(x: 51.58, y: 5.89), control1: CGPoint(x: 51.91, y: 2.55), control2: CGPoint(x: 52.25, y: 4.34))
    path.addCurve(to: CGPoint(x: 47.81, y: 8.3), control1: CGPoint(x: 50.96, y: 7.32), control2: CGPoint(x: 49.45, y: 8.35))
    path.addCurve(to: CGPoint(x: 46.56, y: 8.1), control1: CGPoint(x: 47.34, y: 8.29), control2: CGPoint(x: 46.97, y: 8.26))
    path.addCurve(to: CGPoint(x: 44.24, y: 5.91), control1: CGPoint(x: 45.54, y: 7.68), control2: CGPoint(x: 44.69, y: 7.01))
    path.addLine(to: CGPoint(x: 31.69, y: 8.37))
    path.addCurve(to: CGPoint(x: 30.61, y: 8.02), control1: CGPoint(x: 31.22, y: 8.46), control2: CGPoint(x: 30.85, y: 8.38))
    path.addCurve(to: CGPoint(x: 30.66, y: 6.87), control1: CGPoint(x: 30.38, y: 7.67), control2: CGPoint(x: 30.31, y: 7.2))
    path.addCurve(to: CGPoint(x: 31.67, y: 6.48), control1: CGPoint(x: 30.92, y: 6.62), control2: CGPoint(x: 31.26, y: 6.53))
    path.addLine(to: CGPoint(x: 31.32, y: 3.54))
    path.addCurve(to: CGPoint(x: 31.39, y: 2.96), control1: CGPoint(x: 31.28, y: 3.34), control2: CGPoint(x: 31.24, y: 3.15))
    path.addCurve(to: CGPoint(x: 32.84, y: 3.07), control1: CGPoint(x: 31.54, y: 2.77), control2: CGPoint(x: 32.69, y: 2.43))
    path.closeSubpath()
    path.move(to: CGPoint(x: 49.24, y: 6.04))
    path.addCurve(to: CGPoint(x: 50.06, y: 3.85), control1: CGPoint(x: 49.91, y: 5.51), control2: CGPoint(x: 50.22, y: 4.68))
    path.addCurve(to: CGPoint(x: 48.7, y: 2.21), control1: CGPoint(x: 49.93, y: 3.17), control2: CGPoint(x: 49.44, y: 2.48))
    path.addCurve(to: CGPoint(x: 45.81, y: 3.51), control1: CGPoint(x: 47.51, y: 1.78), control2: CGPoint(x: 46.27, y: 2.32))
    path.addCurve(to: CGPoint(x: 47.55, y: 6.48), control1: CGPoint(x: 45.33, y: 4.78), control2: CGPoint(x: 46.15, y: 6.26))
    path.addCurve(to: CGPoint(x: 49.24, y: 6.04), control1: CGPoint(x: 48.12, y: 6.57), control2: CGPoint(x: 48.78, y: 6.4))
    path.closeSubpath()
    return path
}()

#Preview("Opening") {
    OpeningView(retry: {})
}

#Preview("No connection") {
    NoConnectionView(retry: {})
}
