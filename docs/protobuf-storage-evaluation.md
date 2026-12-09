# Protobuf 存储技术验证（实验，不用于生产数据）

## 验证目标

评估 Protobuf Binary 是否适合作为拾知未来的正文磁盘编码。当前正式存储仍然是 JSON，不迁移用户数据、不改变 repository 读写路径。

## 原型设计

- `src/shared/protobuf-document.proto` 定义版本化消息。
- `src/shared/protobufDocument.ts` 是对应的最小 wire-format 原型编解码器。
- 节点类型、嵌套节点、marks 和重复字段使用 Protobuf 字段编码。
- Tiptap 的动态 `attrs` 保留为 JSON 字符串，避免自定义扩展属性丢失。
- presence 标记保留空数组、空字符串与字段缺失之间的差异。
- 文档 schema version 独立于现有知识库索引版本。

## 执行验证

运行：

```sh
pnpm vitest run --config vitest.config.mjs --configLoader native tests/protobuf-document.spec.ts
```

测试输出 JSON UTF-8 原始字节数、Protobuf 原始字节数、原始体积减少比例，以及双方 gzip 后大小和减少比例。

覆盖中文、标题、段落、代码块、表格、图片、公式、自定义节点属性、空字段往返和损坏数据拒绝。

## 结果解释注意事项

1. JSON 与 Protobuf 必须分别比较原始大小和 gzip 后大小。
2. 当前原型将动态 attrs 编为 JSON 字符串；正式方案若要进一步压缩，必须定义可演进的属性类型策略。
3. 该原型只验证编码体积与正确性，不代表完整性能结论。还需在目标 Windows/macOS 设备测量 encode/decode 耗时、峰值内存、自动保存延迟和崩溃恢复。
4. 不可直接用本原型替换现有 JSON 文件；正式迁移需要双格式读取、原子写入、校验和回滚。
5. 图片和附件仍应独立存储，正文只保存附件引用。
6. 未引入运行时依赖，也未接入正式持久化路径。

## 决策门槛

只有在真实文档样本上确认体积收益明显、编码/解码延迟可接受、所有扩展属性无损往返、版本升级策略可靠后，才讨论生产接入。若 gzip 后收益很小，优先保留 JSON 的可读性与维护优势。
