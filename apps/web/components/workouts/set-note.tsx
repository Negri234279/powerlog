/** The comment written about one set, on its own line under the marks. */
export function SetNote({ children }: { children: string }) {
    return <p className="whitespace-pre-line break-words font-sans text-xs text-text-dim">{children}</p>
}
