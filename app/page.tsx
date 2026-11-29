import Campus from "./campus";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Campus kakaoKey={process.env.NEXT_PUBLIC_KAKAO_JS_KEY?.trim() ?? ""} />;
}
