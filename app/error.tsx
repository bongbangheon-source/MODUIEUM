"use client";

export default function ErrorPage({reset}:{reset():void}) {
  return <main className="service-error">
    <h1>길찾기 화면을 불러오지 못했습니다</h1>
    <p>연결 상태를 확인하고 화면을 다시 열어 주세요.</p>
    <button type="button" className="secondary-action" onClick={reset}>다시 열기</button>
  </main>;
}
