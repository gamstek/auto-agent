import Markdown, { defaultUrlTransform } from 'react-markdown';
import { Children, type ReactNode } from 'react';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { native } from '../../bridge';
import { citationMarker, displayCitationRows } from '../../lib/report-evidence';
import { localFileName, localFilePath, markdownFilePath } from '../../lib/local-files';
import { LocalFileLink } from '../LocalFileLink/LocalFileLink';
import './MarkdownAnswer.css';

export function MarkdownAnswer({
  text,
  localFiles = false,
  evidence,
}: {
  text: string;
  localFiles?: boolean;
  evidence?: {
    prefix: string;
    items: readonly { id: string; description: string; note: string }[];
  };
}) {
  const markers = (children: ReactNode) =>
    !evidence
      ? children
      : Children.map(children, (child) => {
          if (typeof child !== 'string') return child;
          return child.split(citationMarker).map((token, i) => {
            if (i % 2 === 0) return token;
            const item = evidence.items.find((entry) => entry.id === token.slice(1, -1));
            if (!item) return token;
            const target = `${evidence.prefix}-${item.id}`;
            return (
              <button
                key={i}
                type="button"
                className="citation-marker"
                aria-label={`查看证据 ${item.id}`}
                aria-describedby={target}
                title={item.description || item.note}
                onClick={() => {
                  const entry = document.getElementById(target);
                  entry?.focus({ preventScroll: true });
                  entry?.scrollIntoView({ block: 'center' });
                }}
              >
                {token}
              </button>
            );
          });
        });
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [rehypeKatex, { output: 'mathml', trust: false, maxExpand: 500, maxSize: 10 }],
        ]}
        urlTransform={(url, key) =>
          localFiles && key === 'href' && markdownFilePath(url) ? url : defaultUrlTransform(url)
        }
        components={{
          table: ({ children }) => (
            <div className="markdown-table-scroll" role="region" aria-label="数据表格" tabIndex={0}>
              <table>{children}</table>
            </div>
          ),
          p: ({ children, node }) => {
            // A single Markdown newline is normally a space. Keep numbered
            // bibliography entries on separate lines without editing quotes.
            const references = node?.children.some(
              (child) => child.type === 'text' && /(?:^|\n)\[\d+\]\s/.test(child.value),
            );
            return (
              <p className={references ? 'markdown-sources' : undefined}>{markers(children)}</p>
            );
          },
          td: ({ children, style }) => <td style={style}>{markers(children)}</td>,
          li: ({ children, className }) => <li className={className}>{markers(children)}</li>,
          strong: ({ children }) => <strong>{markers(children)}</strong>,
          a: ({ href, children }) => {
            const path = localFiles && href ? markdownFilePath(href) : undefined;
            if (path)
              return (
                <LocalFileLink
                  file={{
                    path,
                    label:
                      typeof children === 'string' && !localFilePath(children)
                        ? children
                        : localFileName(path),
                  }}
                />
              );
            return (
              <a
                href={href}
                onClick={(event) => {
                  event.preventDefault();
                  if (href) void native('open_link', { url: href }).catch(() => {});
                }}
              >
                {children}
              </a>
            );
          },
          img: ({ alt }) => <span>[图片：{alt ?? '外部图片'}]</span>,
        }}
      >
        {displayCitationRows(text)}
      </Markdown>
    </div>
  );
}
