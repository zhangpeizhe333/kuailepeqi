import UIKit
import WebKit
import StoreKit
import AuthenticationServices

/*
 * 快乐佩奇 iOS 版 · 网页壳 + StoreKit 2 内购 + Sign in with Apple + Google 登录
 *
 * 使用方式（Xcode）：
 *   1. 新建 iOS App，Language = Swift，把本文件替换 AppDelegate.swift
 *   2. Info.plist 需要的配置见 README-上架指南.md
 *   3. 必须在 Apple Developer 后台给 App ID 打开 “Sign in with Apple” Capability，
 *      并在 Xcode Target → Signing & Capabilities 添加该 Capability（会生成 entitlements）。
 *   4. App Store Connect 中创建 3 个非消耗型内购商品（Product ID 必须完全一致）：
 *        vip_month    ¥8      30 天会员
 *        vip_year     ¥88     365 天会员
 *        vip_forever  ¥188    永久会员
 */

/* Apple Storefront 的 countryCode 是 ISO 3166-1 alpha-3（"CHN"/"USA"），
   而页面与国家语言表用的是 alpha-2（"CN"/"US"）。这里统一转换。 */
let A3_TO_A2: [String: String] = ["ABW": "AW", "AFG": "AF", "AGO": "AO", "AIA": "AI", "ALA": "AX", "ALB": "AL", "AND": "AD", "ARE": "AE", "ARG": "AR", "ARM": "AM", "ASM": "AS", "ATA": "AQ", "ATF": "TF", "ATG": "AG", "AUS": "AU", "AUT": "AT", "AZE": "AZ", "BDI": "BI", "BEL": "BE", "BEN": "BJ", "BES": "BQ", "BFA": "BF", "BGD": "BD", "BGR": "BG", "BHR": "BH", "BHS": "BS", "BIH": "BA", "BLM": "BL", "BLR": "BY", "BLZ": "BZ", "BMU": "BM", "BOL": "BO", "BRA": "BR", "BRB": "BB", "BRN": "BN", "BTN": "BT", "BVT": "BV", "BWA": "BW", "CAF": "CF", "CAN": "CA", "CCK": "CC", "CHE": "CH", "CHL": "CL", "CHN": "CN", "CIV": "CI", "CMR": "CM", "COD": "CD", "COG": "CG", "COK": "CK", "COL": "CO", "COM": "KM", "CPV": "CV", "CRI": "CR", "CUB": "CU", "CUW": "CW", "CXR": "CX", "CYM": "KY", "CYP": "CY", "CZE": "CZ", "DEU": "DE", "DJI": "DJ", "DMA": "DM", "DNK": "DK", "DOM": "DO", "DZA": "DZ", "ECU": "EC", "EGY": "EG", "ERI": "ER", "ESH": "EH", "ESP": "ES", "EST": "EE", "ETH": "ET", "FIN": "FI", "FJI": "FJ", "FLK": "FK", "FRA": "FR", "FRO": "FO", "FSM": "FM", "GAB": "GA", "GBR": "GB", "GEO": "GE", "GGY": "GG", "GHA": "GH", "GIB": "GI", "GIN": "GN", "GLP": "GP", "GMB": "GM", "GNB": "GW", "GNQ": "GQ", "GRC": "GR", "GRD": "GD", "GRL": "GL", "GTM": "GT", "GUF": "GF", "GUM": "GU", "GUY": "GY", "HKG": "HK", "HMD": "HM", "HND": "HN", "HRV": "HR", "HTI": "HT", "HUN": "HU", "IDN": "ID", "IMN": "IM", "IND": "IN", "IOT": "IO", "IRL": "IE", "IRN": "IR", "IRQ": "IQ", "ISL": "IS", "ISR": "IL", "ITA": "IT", "JAM": "JM", "JEY": "JE", "JOR": "JO", "JPN": "JP", "KAZ": "KZ", "KEN": "KE", "KGZ": "KG", "KHM": "KH", "KIR": "KI", "KNA": "KN", "KOR": "KR", "KWT": "KW", "LAO": "LA", "LBN": "LB", "LBR": "LR", "LBY": "LY", "LCA": "LC", "LIE": "LI", "LKA": "LK", "LSO": "LS", "LTU": "LT", "LUX": "LU", "LVA": "LV", "MAC": "MO", "MAF": "MF", "MAR": "MA", "MCO": "MC", "MDA": "MD", "MDG": "MG", "MDV": "MV", "MEX": "MX", "MHL": "MH", "MKD": "MK", "MLI": "ML", "MLT": "MT", "MMR": "MM", "MNE": "ME", "MNG": "MN", "MNP": "MP", "MOZ": "MZ", "MRT": "MR", "MSR": "MS", "MTQ": "MQ", "MUS": "MU", "MWI": "MW", "MYS": "MY", "MYT": "YT", "NAM": "NA", "NCL": "NC", "NER": "NE", "NFK": "NF", "NGA": "NG", "NIC": "NI", "NIU": "NU", "NLD": "NL", "NOR": "NO", "NPL": "NP", "NRU": "NR", "NZL": "NZ", "OMN": "OM", "PAK": "PK", "PAN": "PA", "PCN": "PN", "PER": "PE", "PHL": "PH", "PLW": "PW", "PNG": "PG", "POL": "PL", "PRI": "PR", "PRK": "KP", "PRT": "PT", "PRY": "PY", "PSE": "PS", "PYF": "PF", "QAT": "QA", "REU": "RE", "ROU": "RO", "RUS": "RU", "RWA": "RW", "SAU": "SA", "SDN": "SD", "SEN": "SN", "SGP": "SG", "SGS": "GS", "SHN": "SH", "SJM": "SJ", "SLB": "SB", "SLE": "SL", "SLV": "SV", "SMR": "SM", "SOM": "SO", "SPM": "PM", "SRB": "RS", "SSD": "SS", "STP": "ST", "SUR": "SR", "SVK": "SK", "SVN": "SI", "SWE": "SE", "SWZ": "SZ", "SXM": "SX", "SYC": "SC", "SYR": "SY", "TCA": "TC", "TCD": "TD", "TGO": "TG", "THA": "TH", "TJK": "TJ", "TKL": "TK", "TKM": "TM", "TLS": "TL", "TON": "TO", "TTO": "TT", "TUN": "TN", "TUR": "TR", "TUV": "TV", "TWN": "TW", "TZA": "TZ", "UGA": "UG", "UKR": "UA", "UMI": "UM", "URY": "UY", "USA": "US", "UZB": "UZ", "VAT": "VA", "VCT": "VC", "VEN": "VE", "VGB": "VG", "VIR": "VI", "VNM": "VN", "VUT": "VU", "WLF": "WF", "WSM": "WS", "YEM": "YE", "ZAF": "ZA", "ZMB": "ZM", "ZWE": "ZW"]

func iso2(_ code: String?) -> String {
    let c = (code ?? "").uppercased()
    if c.count == 2 { return c }
    if c.count == 3 { return A3_TO_A2[c] ?? "" }
    return ""
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        /* iOS 13 起使用 UIScene 生命周期，界面在 SceneDelegate 中创建。
           iOS 26/27 起，未适配 Scene 生命周期的 App 会在启动时被系统终止（表现为闪退），
           这里做完整适配以保证 iOS 27 正常启动。 */
        return true
    }

    /* 指定使用 SceneDelegate 创建窗口（iOS 13+ 支持，iOS 27 强制要求） */
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let cfg = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        cfg.delegateClass = SceneDelegate.self
        return cfg
    }
}

/* 场景代理：负责创建窗口与根控制器（替代旧版 AppDelegate 里直接建 window） */
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let ws = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: ws)
        let vc = ShellViewController()
        window.rootViewController = vc
        window.makeKeyAndVisible()
        self.window = window
        IAPManager.shared.webView = vc.webView
        IAPManager.shared.start()
        AuthManager.shared.webView = vc.webView
    }
}

final class ShellViewController: UIViewController, WKNavigationDelegate {
    var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()
        let cfg = WKWebViewConfiguration()
        cfg.preferences.isElementFullscreenEnabled = true
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []

        let content = WKUserContentController()
        content.add(IAPScriptHandler.shared, name: "iap")
        content.add(AuthScriptHandler.shared, name: "apple")
        content.add(AuthScriptHandler.shared, name: "google")
        /* 关键：在网页任何脚本执行之前注入商店地区与系统语言，
           i18n.js 的 detect() 首帧即可据此选出正确默认语言。 */
        /* 国家/地区以 App Store 商店地区为准（StoreKit 同步接口，首帧即可用）；
           拿不到时才退回设备地区。这样可以保证中国区账号不会被设备地区误判。 */
        let storeCode = iso2(SKPaymentQueue.default().storefront?.countryCode)
        let regionCode = storeCode.isEmpty ? (Locale.current.regionCode ?? "").uppercased() : storeCode
        let bootLang = Locale.preferredLanguages.first ?? "en"
        let escBoot = bootLang.replacingOccurrences(of: "\\", with: "\\\\")
                               .replacingOccurrences(of: "\"", with: "\\\"")
        let isCNBoot = regionCode == "CN"
        var bootJS = "window.__SYS_COUNTRY=\"\(regionCode)\";window.__SYS_LANG=\"\(escBoot)\";window.__CN_STORE=\(isCNBoot ? "true" : "false");"
        if isCNBoot {
            bootJS += "document.addEventListener('DOMContentLoaded',function(){document.documentElement.classList.add('cn-store')});"
        }
        content.addUserScript(WKUserScript(source: bootJS,
                                           injectionTime: .atDocumentStart,
                                           forMainFrameOnly: true))
        cfg.userContentController = content

        /* 状态栏那条底色必须和网页顶栏一致（#171227），否则顶部会露出一条更深的色带 */
        view.backgroundColor = UIColor(red: 0x17/255.0, green: 0x12/255.0, blue: 0x27/255.0, alpha: 1)
        webView = WKWebView(frame: .zero, configuration: cfg)
        webView.navigationDelegate = self
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        /* 关闭 iOS 橡皮筋回弹：登录页内容不满一屏时，禁止整页被上下拖动/弹动 */
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.alwaysBounceHorizontal = false
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.backgroundColor = view.backgroundColor
        webView.isOpaque = false
        view.addSubview(webView)
        // 网页落在安全区内：顶部避开状态栏（时间/信号/电量），彻底防止顶栏重叠
        webView.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])

        // App 审核期间可以指向线上 iOS 版；也可以打包本地 HTML（改成 Bundle 资源 URL）
        let url = URL(string: "https://zhangpeizhe333.github.io/kuailepeqi/ios/")!
        /* 使用默认缓存策略：页面内 CSS/JS 已带 Date.now() 时间戳，版本更新会自动破缓存。
           之前用 reloadIgnoring... 强刷会让首次安装/更新后每次都全量重下（含 1.3MB 音乐），
           资源没到位就出现短暂白屏；改为正常策略后二次打开走缓存，消除白屏。 */
        let req = URLRequest(url: url,
                             cachePolicy: .useProtocolCachePolicy,
                             timeoutInterval: 25)
        webView.load(req)
    }

    /* 首屏加载失败兜底：首次安装/更新后若网络异常导致页面没起来，
       点「重试」重新加载，避免停在空白页。 */
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let msg = "页面加载失败，请检查网络后重试。"
        let js = "if(!document.getElementById('__reloadBtn')){var d=document.createElement('div');d.id='__reloadBtn';d.style.cssText='position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:#100c1e;color:#fff;z-index:99999;font-size:15px';d.innerHTML='<div>\\(msg)</div><button onclick=\\\"location.reload()\\\" style=\\\"padding:12px 28px;border:0;border-radius:12px;background:#ffd76a;color:#171227;font-weight:700;font-size:15px\\\">重试</button>';document.body.appendChild(d);}"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // 站外链接（隐私政策、条款）交给系统浏览器打开，审核时更友好
        if let host = navigationAction.request.url?.host,
           !host.contains("zhangpeizhe333.github.io"),
           navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(navigationAction.request.url!)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    /* 页面加载完成后，按 App Store 账户所在国家/地区决定是否关闭社交功能。
       中国大陆区(CN)依政策不提供 UGC/聊天/好友等社交能力：注入 cn-store class，
       网页据此隐藏「神秘花园/社区群聊/游戏好友/私信」入口并停止相关后台轮询。
       非 CN 区不注入，功能保持完整。地区取自 StoreKit 的 Storefront（账户商店地区）。 */
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Task { @MainActor in
            let rawCountry = await Storefront.current?.countryCode
            let country = iso2(rawCountry)
            let isCN = country == "CN"
            print("[region] App Store country=\(country.isEmpty ? "nil" : country) isCN=\(isCN)")
            let sysLang = Locale.preferredLanguages.first ?? "en"
            let escLang = sysLang.replacingOccurrences(of: "\\", with: "\\\\")
                                  .replacingOccurrences(of: "\"", with: "\\\"")
            let langJS = "window.__SYS_LANG=\"\(escLang)\";"
            let js = langJS + "window.__SYS_COUNTRY=\"\(country)\";"
                   + (isCN
                ? "window.__CN_STORE=true;document.documentElement.classList.add('cn-store');"
                : "window.__CN_STORE=false;document.documentElement.classList.remove('cn-store');")
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

/* ============================================================
   JS ↔ Swift 桥
   - iap    : window.webkit.messageHandlers.iap.postMessage({action:'buy'|'restore'|'prices', sku})
   - apple  : ...messageHandlers.apple.postMessage({action:'signIn'})
   - google : ...messageHandlers.google.postMessage({action:'signIn'})
   回调统一写回 window.__iapResult / window.__appleResult / window.__googleResult
   ============================================================ */
final class IAPScriptHandler: NSObject, WKScriptMessageHandler {
    static let shared = IAPScriptHandler()

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }
        Task { @MainActor in
            switch action {
            case "buy":
                let sku = body["sku"] as? String ?? ""
                await IAPManager.shared.buy(sku: sku)
            case "restore":
                await IAPManager.shared.restore()
            case "prices":
                await IAPManager.shared.prices()
            default:
                break
            }
        }
    }
}

final class AuthScriptHandler: NSObject, WKScriptMessageHandler {
    static let shared = AuthScriptHandler()

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String, action == "signIn" else { return }
        Task { @MainActor in
            if message.name == "apple" {
                AuthManager.shared.appleSignIn()
            } else if message.name == "google" {
                AuthManager.shared.googleSignIn()
            }
        }
    }
}

/* ============================================================
   登录管理：Sign in with Apple + Google（Supabase OAuth）
   ============================================================ */
final class AuthManager: NSObject,
                         ASAuthorizationControllerDelegate,
                         ASAuthorizationControllerPresentationContextProviding,
                         ASWebAuthenticationPresentationContextProviding {
    static let shared = AuthManager()
    weak var webView: WKWebView?
    private var authSession: ASWebAuthenticationSession?

    // MARK: - Sign in with Apple
    func appleSignIn() {
        let provider = ASAuthorizationAppleIDProvider()
        let request = provider.createRequest()
        request.requestedScopes = [.fullName, .email]
        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        controller.performRequests()
    }

    func authorizationController(controller: ASAuthorizationController,
                                 didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential else {
            notifyApple(["ok": false, "err": "unknown"])
            return
        }
        let user = credential.user
        let identityToken = String(data: credential.identityToken ?? Data(), encoding: .utf8) ?? ""

        // Apple 只在「首次授权」返回 email / fullName，之后同一用户再次登录不会返回。
        // 缓存到 UserDefaults，后续登录沿用，保证 H5 端拿得到邮箱做账号标识。
        let email: String
        if let e = credential.email, !e.isEmpty {
            email = e
            UserDefaults.standard.set(e, forKey: "kp_apple_email_" + user)
        } else {
            email = UserDefaults.standard.string(forKey: "kp_apple_email_" + user) ?? "Apple"
        }

        var name = ""
        if let fullName = credential.fullName {
            name = [fullName.givenName, fullName.familyName]
                .compactMap { $0 }.joined(separator: " ")
        }
        if name.isEmpty {
            name = UserDefaults.standard.string(forKey: "kp_apple_name_" + user) ?? ""
        } else {
            UserDefaults.standard.set(name, forKey: "kp_apple_name_" + user)
        }

        notifyApple([
            "ok": true,
            "user": user,
            "idToken": identityToken,
            "email": email,
            "name": name,
        ])
    }

    func authorizationController(controller: ASAuthorizationController,
                                 didCompleteWithError error: Error) {
        let nsError = error as NSError
        if nsError.code == ASAuthorizationError.canceled.rawValue {
            notifyApple(["ok": false, "err": "cancel"])
        } else {
            notifyApple(["ok": false, "err": "failed"])
        }
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        return webView?.window ?? UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow }) ?? UIWindow()
    }

    // MARK: - Google（Supabase OAuth + ASWebAuthenticationSession）
    func googleSignIn() {
        let supabase = "https://urvoelbmqdlkbdicthlc.supabase.co"
        let redirect = "kuailepeqi://auth-callback"
        let encoded = redirect.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? redirect
        let urlString = supabase + "/auth/v1/authorize?provider=google&redirect_to=" + encoded
        guard let url = URL(string: urlString) else {
            notifyGoogle(["ok": false, "err": "badurl"])
            return
        }
        let session = ASWebAuthenticationSession(
            url: url,
            callbackURLScheme: "kuailepeqi"
        ) { [weak self] callbackURL, error in
            guard let self = self else { return }
            if let error = error {
                let ns = error as NSError
                if ns.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                    self.notifyGoogle(["ok": false, "err": "cancel"])
                } else {
                    self.notifyGoogle(["ok": false, "err": "failed"])
                }
                return
            }
            guard let cb = callbackURL,
                  let fragment = cb.fragment else {
                self.notifyGoogle(["ok": false, "err": "nofragment"])
                return
            }
            let params = self.parseQuery(fragment)
            guard let token = params["access_token"] else {
                self.notifyGoogle(["ok": false, "err": "notoken"])
                return
            }
            // H5 的 __googleResult 走 session.access_token 分支
            self.notifyGoogle(["ok": true, "session": ["access_token": token]])
        }
        session.presentationContextProvider = self
        session.prefersEphemeralWebBrowserSession = false
        self.authSession = session
        session.start()
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return webView?.window ?? UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow }) ?? UIWindow()
    }

    // MARK: - 工具
    private func parseQuery(_ query: String) -> [String: String] {
        var result: [String: String] = [:]
        for pair in query.split(separator: "&") {
            let kv = pair.split(separator: "=", maxSplits: 1)
            if kv.count == 2 {
                let key = String(kv[0])
                let value = String(kv[1]).removingPercentEncoding ?? String(kv[1])
                result[key] = value
            }
        }
        return result
    }

    private func js(_ function: String, _ dict: [String: Any]) {
        guard let webView = webView else { return }
        let data = try? JSONSerialization.data(withJSONObject: dict, options: [])
        let json = String(data: data ?? Data(), encoding: .utf8) ?? "{}"
        webView.evaluateJavaScript("\(function)(\(json))", completionHandler: nil)
    }

    private func notifyApple(_ dict: [String: Any]) { js("window.__appleResult", dict) }
    private func notifyGoogle(_ dict: [String: Any]) { js("window.__googleResult", dict) }
}

@available(iOS 15.0, *)
final class IAPManager {
    static let shared = IAPManager()
    weak var webView: WKWebView?
    private var updatesTask: Task<Void, Never>?

    /// 商品 ID → 页面会员方案（与 JS 侧 IAP_SKUS 保持一致）
    private let plans: [String: (days: Int, plan: String)] = [
        "vip_month": (30, "30 天"),
        "vip_year": (365, "1 年"),
        "vip_forever": (36500, "永久"),
    ]

    func start() {
        guard #available(iOS 15.0, *) else { return }
        updatesTask = Task { [weak self] in
            for await result in Transaction.updates {
                if case .verified(let t) = result {
                    await t.finish()
                    await MainActor.run {
                        self?.notify(type: "restored", sku: t.productID, tx: String(t.id))
                    }
                }
            }
        }
    }

    @available(iOS 15.0, *)
    func buy(sku: String) async {
        do {
            let products = try await Product.products(for: [sku])
            guard let product = products.first else { notify(type: "error"); return }
            let result = try await product.purchase()
            switch result {
            case .success(let verification):
                if case .verified(let transaction) = verification {
                    await transaction.finish()
                    notify(type: "bought", sku: sku, tx: String(transaction.id))
                } else {
                    notify(type: "error")
                }
            case .userCancelled:
                notify(type: "cancel")
            default:
                notify(type: "error")
            }
        } catch {
            notify(type: "error")
        }
    }

    @available(iOS 15.0, *)
    func restore() async {
        do {
            try await AppStore.sync()
            var found = 0
            for await result in Transaction.currentEntitlements {
                if case .verified(let t) = result {
                    found += 1
                    await MainActor.run { notify(type: "restored", sku: t.productID, tx: String(t.id)) }
                }
            }
            if found == 0 { notify(type: "empty") }
        } catch {
            notify(type: "error")
        }
    }

    @available(iOS 15.0, *)
    func prices() async {
        do {
            let products = try await Product.products(for: Array(plans.keys))
            var map: [String: String] = [:]
            for p in products {
                map[p.id] = p.displayPrice
            }
            guard let webView = webView else { return }
            let data = try? JSONSerialization.data(withJSONObject: map, options: [])
            let json = String(data: data ?? Data(), encoding: .utf8) ?? "{}"
            webView.evaluateJavaScript("window.__iapPrices(\(json))", completionHandler: nil)
        } catch {
            // 价格拉取失败不影响购买
        }
    }

    /// 通知网页：window.KKIAP.callback({...}) → 页面 __iapResult → 开通/提示
    private func notify(type: String, sku: String = "", tx: String = "") {
        guard let webView = webView else { return }
        let js: String
        switch type {
        case "bought", "restored":
            js = String(format: "KKIAP.callback({type:'%@',sku:'%@',tx:'%@'})", type, sku, tx)
        default:
            js = String(format: "KKIAP.callback({type:'%@'})", type)
        }
        webView.evaluateJavaScript(js, completionHandler: nil)
    }
}
