# 项目协作约定

检查线上网站可用性时，请使用浏览器访问，或在命令行请求中模拟真实浏览器的请求头。直接使用 curl 默认 User-Agent 访问首页可能返回 500，不能仅凭该结果判断网站故障。可用以下命令检查首页：

```bash
curl -L --max-time 20 -A 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' -o /dev/null -w 'HTTP %{http_code}, time %{time_total}s\n' https://parity.sirhao.top/
```

排障时还需结合浏览器实际页面、受影响接口及服务端日志判断；使用浏览器请求头后出现的 500 仍需调查。
