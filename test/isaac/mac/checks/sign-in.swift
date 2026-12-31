// Checks of what decides whether a text or a picture holds a filled password, and of the browsers. Made-up passwords only.
import AppKit

func checkSignIn() {
    let p = "made-up p@ss+77/ü"
    for (what, text) in [("as typed", "x \(p) y"), ("in an address", "https://a.example/?q=made-up%20p%40ss%2B77%2F%C3%BC&b=1"), ("as a form sends it", "https://a.example/?q=made-up+p%40ss%2b77%2f%c3%bc"), ("encoded twice", "made-up%2520p%2540ss%252B77%252F%25C3%25BC"),
                         ("in capitals", p.uppercased()), ("without its space", "made-upp@ss+77/ü"), ("over two lines", "made-up\np@ss+77/ü"), ("in another form of ü", p.decomposedStringWithCanonicalMapping), ("cut at the end", "Page made-up p@s…")] {
        check("the password \(what)", SignInRules.isIn(p, text))
    }
    for text in ["", "made-up", "made-up pass 77", "https://a.example/?q=100%", "% %4 %zz", "Page mad…", "made-up p@ss+78/ü"] { check("not in “\(text)”", !SignInRules.isIn(p, text)) }
    check("a short one as a word", SignInRules.isIn("1234", "PIN 1234.") && SignInRules.isIn("1234", "?pin=1234&x") && !SignInRules.isIn("1234", "in 12345 days") && !SignInRules.isIn("abC", "abc"))
    check("codes that are none", SignInRules.decoded("100% %4 %zz%41") == "100% %4 %zzA")

    let q = "Il0ve-Pizza!8"
    for lines in [["Il0ve-Pizza!8"], ["Password: IlOve-Pizzal8 Hide"], ["1love-Pizza!B"], ["Il0ve-", "Pizza!8"], ["Il0ve Pizza 8"], ["Il0ve-Plzza!3"]] { check("seen in \(lines)", SignInRules.isSeen(q, lines)) }
    for lines in [[], ["I love pasta and more"], ["Sign in", "Username", "Password", "Forgot your password?"], ["Pizza Hut, 8 km"]] { check("not seen in \(lines)", !SignInRules.isSeen(q, lines)) }
    check("a short one in a picture", SignInRules.isSeen("k7Qz", ["code k7Qz ok"]) && !SignInRules.isSeen("k7Qz", ["walk7qzone"]))

    // Before any login was filled in, nothing is held back and nothing is black.
    check("a box for the user", ["Email", "User name", "Mobile number", " loginUserId"].allSatisfy(SignInRules.isForUser) && !["Company ID", "Customer", "Branch"].contains(where: SignInRules.isForUser))
    check("nothing to hide yet", SignIn.shared.mayLeave(app: nil, at: Date().timeIntervalSince1970 * 1000, texts: ["anything"]) && SignIn.shared.areas(until: ticks() + 1) == [])
    let page = CGRect(x: 0, y: 34, width: 1710, height: 980), list = CGRect(x: 571, y: 467, width: 303, height: 200), other = CGRect(x: 90, y: 90, width: 900, height: 700)
    check("a list of suggestions is no window", SignInRules.isTop(page, shown: [list, page], listed: [page]))
    check("another window of the browser is one", !SignInRules.isTop(page, shown: [other, page], listed: [page, other]) && !SignInRules.isTop(page, shown: [], listed: [page]))
    check("a program that is no browser", Browsers.way(getpid()) == nil && Browsers.way(1) == nil)
}
