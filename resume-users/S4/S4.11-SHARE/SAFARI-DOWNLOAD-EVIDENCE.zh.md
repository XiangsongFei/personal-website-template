# Safari 系统下载补充证据

本说明是对 `s411-share-final-evidence-r01` 原始材料的后验核对。原始运行继续记为 `STOPPED_AND_CLEANED`。

1. 原始观察记录绑定源码 `b8aef4ef68ed6c637cb0e01001e90b7fab939a89` 和工件 SHA-256 `96df00b917700f909bf4690c9f67bc5e8dcb03a6a4e5f6de2a48571244189b65`。该运行经过真实 Owner、PostgreSQL 和原生 Storage 授权链，文件归属及原生版本有独立记录。
2. 绑定源码的 `scripts/s411-share/browser.mjs` 第 80–111 行只在空闲的专用路径上点击 Safari 的实际下载按钮。进入撤销回调前，代码先用 `lstatSync` 验证本机文件存在、属于当次进程用户、是非符号链接的普通文件，然后读取文件并核对长度及 SHA-256。备用 Blob 分支不会执行撤销回调。
3. 原始停止栈命中上述源码第 102 行的撤销回调。原始 `files` 记录中的 ready 文件是 `Local resume v1.pdf`，1,980 字节，原生 Storage 版本 `2e19453b-7671-44c7-9260-999e683f64b7`，SHA-256 `e62ed6df245fab6cdf9767ef6cda80fb52dbf15db920e3a1b0de30eeab44f30d`。因此系统落盘及摘要核验已经执行并成功。独立下载回执位于停止点之后，当时没有写出。

本次停止点之后的 Safari 下载拒绝没有执行。此前独立真实运行的撤销拒绝证据仍有效。原始回执 SHA-256 为 `657a48941b126bb5832cc28cc2838a5b32b2da327a5e390ecc12eb3cdc7a8963`，原始观察记录 SHA-256 为 `aea3c49568bffcac5a38ae63ef718b8c3b84e6feee8a07c81bec3ad6fc839c0c`。
