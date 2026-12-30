import type { Metadata } from "next";
import { LandingNext } from "../../landing-next";
import { SiteFooter } from "../../legal-page";

// D98: a private preview of the redesigned landing page, until it is approved. Not indexed.
export const metadata: Metadata = {
  title: "Landing preview · Evok",
  robots: { index: false, follow: false },
};

export default function LandingPreview() {
  return <LandingNext footer={<SiteFooter />} />;
}
