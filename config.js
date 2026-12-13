/*
 * AI Room 비서실 — 공개 설정
 *
 * 여기에는 비밀이 들어가지 않습니다.
 *  - RELAY_BASE_URL   : Render 에 올린 릴레이 서버의 공개 주소
 *  - GOOGLE_CLIENT_ID : Google Cloud Console 에서 만든 웹 OAuth 클라이언트 ID (공개 값)
 *
 * RELAY_API_KEY 같은 공용 API 키는 절대 이 파일이나 프런트엔드 어디에도 넣지 마세요.
 * 두 값 모두 화면의 [설정] 패널에서 브라우저(localStorage)에 저장해 덮어쓸 수 있습니다.
 */
window.AIROOM_CONFIG = Object.freeze({
  RELAY_BASE_URL: "https://airoom-relay.onrender.com",
  GOOGLE_CLIENT_ID: "72002162467-op6ib1l7p7pssfcut462dhainiukvl9k.apps.googleusercontent.com"
});
