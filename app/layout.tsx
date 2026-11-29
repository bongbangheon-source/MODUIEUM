import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "모두이음 | 연세대학교 신촌캠퍼스",
  description: "연세대학교 신촌캠퍼스 보행 접근성 지도",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="ko"><body>{children}</body></html>;
}
