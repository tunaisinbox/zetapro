// 最初の読み込み画面(ロボット認証)。認証に通るまで、サイト本体は一切返さない。
export function gateHtml(sitekey) {
  const key = String(sitekey || "").replace(/[^A-Za-z0-9_-]/g, "");
  const widget = key
    ? '<div class="cf-turnstile" data-sitekey="' + key + '" data-callback="onOk" data-error-callback="onErr" data-expired-callback="onErr" data-theme="auto"></div>'
    : '<p class="err">認証の設定が完了していません(TURNSTILE_SITEKEY)。</p>';

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>確認しています</title>
<style>
:root{--bg:#f6f5ff;--panel:#fff;--ink:#1d2340;--sub:#6b7094;--line:#dedcf3;--accent:#6f5cff}
@media (prefers-color-scheme:dark){:root{--bg:#12142a;--panel:#1b1e3a;--ink:#ecebff;--sub:#a4a8cf;--line:#323662;--accent:#9a8cff}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);
  font-family:"Hiragino Maru Gothic ProN","Yu Gothic",system-ui,sans-serif;line-height:1.7;padding:20px}
.card{width:min(420px,100%);background:var(--panel);border:1px solid var(--line);border-radius:20px;padding:28px 24px;text-align:center}
h1{font-size:20px;margin:0 0 8px}
p{margin:0 0 14px;color:var(--sub);font-size:14px}
.err{color:#d8343f}
#w{min-height:70px;display:flex;justify-content:center;align-items:center}
button{font:inherit;font-weight:700;border:0;border-radius:999px;padding:10px 20px;background:var(--accent);color:#fff;cursor:pointer}
[hidden]{display:none}
</style>
</head>
<body>
<main class="card">
  <h1>確認しています</h1>
  <p id="msg">ロボットでないことを確認します。そのままお待ちください。</p>
  <div id="w">${widget}</div>
  <button id="retry" type="button" hidden onclick="location.reload()">読み込み直す</button>
  <p style="margin-top:14px;font-size:12px">うまく進まないときは、Cookieを有効にしてください。</p>
</main>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
<script>
function fail(){
  document.getElementById('msg').textContent='確認できませんでした。もう一度ためしてください。';
  document.getElementById('retry').hidden=false;
}
function onErr(){ fail(); }
function onOk(token){
  document.getElementById('msg').textContent='確認できました。ひらいています…';
  fetch('/api/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:token})})
    .then(function(r){return r.json().catch(function(){return {}})})
    .then(function(j){ if(j&&j.ok){location.reload()}else{fail()} })
    .catch(fail);
}
</script>
</body>
</html>`;
}
