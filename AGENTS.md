# Firefox 商店更新（AMO）

- 仅检查状态用 `npm run check:amo`。它只读取 Mozilla 上的版本和审核状态，不会提交更新。
- 仅在用户明确要求发版且范围包含 Firefox 商店时，才执行下面的发布命令。单独提交 Git、推送代码或构建安装包不会自动提交 AMO。
- 本机凭据由脚本从项目根目录的 `.keys/amo.json` 读取（字段 `apiKey`、`apiSecret`）。独立工作区不一定有此文件。不要打印、提交或公开凭据、签名私钥或 `.keys/` 目录。

发布前确认 `package.json` 和 `src/manifest.ts` 的版本一致，类型检查和全量单测通过，并从干净的发布提交执行。源码包会读取已跟踪文件的磁盘内容，不要为清理工作区而丢弃或夹带其他人的修改。

```sh
npm run publish:firefox -- "中文版本说明" "English release notes" "Optional reviewer notes"
```

将示例文字替换为本次更新内容，最后一项可省略。脚本会打包、提交 XPI 和源码，核对中英文说明，并跳过已提交版本。如果上传中断，先检查 AMO 上该版本和源码的状态。提交成功不等于审核通过。
