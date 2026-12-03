import type { LanguageModelMiddleware } from 'ai';

/** Apply on every model request, including replayed history. Leave persisted
 * messages, file artifacts and read-tool text results unchanged. */
const omitted = {
  type: 'text' as const,
  text: '[模型附件仅支持图片。非图片文件未发送；本地 PDF 和 Excel 请通过文件路径读取。]',
};
function imageOnly<T extends { type: string; mediaType?: string; data?: unknown }>(part: T) {
  if (part.type !== 'file') return part;
  const type = part.mediaType?.toLowerCase();
  if (
    !type ||
    !['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image', 'image/*'].includes(type)
  )
    return omitted;
  const data = part.data as { type?: string; data?: string | Uint8Array; url?: URL } | undefined;
  if (data?.type === 'url')
    return {
      type: 'text' as const,
      text: '[远程图片未作为附件发送：无法核验图片内容。请提供本地图片。]',
    };
  if (data?.type !== 'data' || !data.data) return omitted;
  const header =
    typeof data.data === 'string'
      ? Buffer.from(data.data.slice(0, 24), 'base64')
      : Buffer.from(data.data.subarray(0, 16));
  const mime =
    header.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      ? 'image/png'
      : header.subarray(0, 3).toString('hex') === 'ffd8ff'
        ? 'image/jpeg'
        : /^GIF8[79]a/.test(header.toString('ascii'))
          ? 'image/gif'
          : header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP'
            ? 'image/webp'
            : undefined;
  return mime && (type === mime || type === 'image' || type === 'image/*')
    ? { ...part, mediaType: mime }
    : omitted;
}
export const imageAttachments: LanguageModelMiddleware = {
  specificationVersion: 'v4',
  async transformParams({ params }) {
    return {
      ...params,
      prompt: params.prompt.map((message) => {
        if (message.role === 'user') return { ...message, content: message.content.map(imageOnly) };
        if (message.role === 'assistant')
          return { ...message, content: message.content.map(imageOnly) };
        if (message.role === 'tool')
          return {
            ...message,
            content: message.content.map((part) =>
              part.type === 'tool-result' && part.output.type === 'content'
                ? { ...part, output: { ...part.output, value: part.output.value.map(imageOnly) } }
                : part,
            ),
          };
        return message;
      }),
    };
  },
};
