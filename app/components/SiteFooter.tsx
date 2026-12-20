import {getLang} from "../../lib/lang-server";
import {tFor} from "../../lib/i18n";

/** The footer on every page: the same links the homepage had, plus the plain-language
 *  note that GoToday lists other people's events and doesn't sell tickets. */
export default async function SiteFooter(){
 const lang=await getLang(),t=tFor(lang);
 return <footer className="siteFoot">
  <nav className="footLinks"><a href="/me">{t("My GoToday")}</a><a href="/privacy">{t("Privacy")}</a><a href="/terms">{t("Terms")}</a></nav>
  <p className="siteDisclaimer">{t("Event details come from public sources and can change. GoToday doesn't organize these events or sell tickets — please confirm the time, place, and tickets with the organizer or venue before you go.")}</p>
 </footer>;
}
