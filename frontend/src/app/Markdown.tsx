import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";

// The default schema also allows irc, tel and similar; runbooks only need these three.
const schema = {
  ...defaultSchema,
  protocols: { ...defaultSchema.protocols, href: ["http", "https", "mailto"] },
};

const SAFE_HREF = /^(https?:|mailto:)/i;

// Sanitising strips unsafe hrefs but leaves a dead <a>; relative links would
// also resolve against the app, so anything not explicitly safe is plain text.
const components: Components = {
  a({ href, children }) {
    if (!href || !SAFE_HREF.test(href)) return <span>{children}</span>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
};

type MarkdownProps = { source: string; className?: string };

// Raw HTML is never enabled: react-markdown drops it unless rehype-raw is added.
export function Markdown({ source, className }: MarkdownProps) {
  return (
    <div className={className ? `markdown ${className}` : "markdown"}>
      <ReactMarkdown rehypePlugins={[[rehypeSanitize, schema]]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}
