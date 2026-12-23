// Native child process. Read one request on stdin. Nothing is accepted from a web page.
import { runSession } from "./session.ts";
import { HttpStatusError } from "./http.ts";

async function run() {
  let raw = "";
  for await (const part of process.stdin.setEncoding("utf8")) raw += part;
  return runSession(JSON.parse(raw));
}
run().then(
  (result) => console.log(JSON.stringify(result)),
  (err) => {
    const error =
      err instanceof HttpStatusError
        ? err.status === 401
          ? "授权失效，请检查配对与交易所密钥"
          : err.status === 409
            ? "数据已变化或钱包冲突，请重新预览"
            : err.status === 400
              ? "账户身份、钱包绑定或成本币种冲突，请核对后重试"
              : "请求失败 HTTP " + err.status
        : err instanceof Error && /[\u4e00-\u9fff]/.test(err.message)
          ? err.message
          : "连接失败，请检查配置";
    console.log(JSON.stringify({ error }));
  },
);
