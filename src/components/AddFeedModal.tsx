import {useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type KeyboardEvent} from 'react';
import {Loader2, Plus, Upload, X} from 'lucide-react';

interface SuggestedFeed {
  name: string;
  url: string;
}

const SUGGESTED_FEEDS: SuggestedFeed[] = [
  {name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml'},
  {name: 'Wired', url: 'https://www.wired.com/feed/rss'},
  {name: 'Dezeen', url: 'https://www.dezeen.com/feed/'},
  {name: 'Literary Hub', url: 'https://lithub.com/feed/'},
  {name: 'Quanta Magazine', url: 'https://api.quantamagazine.org/feed/'},
];

interface AddFeedModalProps {
  existingUrls: string[];
  existingTopics: string[];
  onAdd: (url: string, topics: string[]) => Promise<void>;
  onUploadXml: (file: File, topics: string[]) => Promise<void>;
  onClose: () => void;
}

function normalizeTopics(raw: string): string[] {
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && t.length <= 40);
}

function mergeUniqueTopics(base: string[], additions: string[]): string[] {
  const seen = new Set(base.map((t) => t.toLowerCase()));
  const next = [...base];
  for (const item of additions) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      next.push(item);
    }
  }
  return next;
}

export function AddFeedModal({
  existingUrls,
  existingTopics,
  onAdd,
  onUploadXml,
  onClose,
}: AddFeedModalProps) {
  const [url, setUrl] = useState('');
  const [topicInput, setTopicInput] = useState('');
  const [topics, setTopics] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingXml, setUploadingXml] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const commitTopicInput = (rawValue?: string): string[] => {
    const parsed = normalizeTopics(rawValue ?? topicInput);
    if (parsed.length === 0) return topics;
    const merged = mergeUniqueTopics(topics, parsed);
    setTopics(merged);
    setTopicInput('');
    return merged;
  };

  const handleTopicKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commitTopicInput();
    } else if (e.key === 'Backspace' && !topicInput && topics.length > 0) {
      setTopics((prev) => prev.slice(0, -1));
    }
  };

  const handleRemoveTopic = (topicToRemove: string) => {
    setTopics((prev) => prev.filter((t) => t.toLowerCase() !== topicToRemove.toLowerCase()));
  };

  const handleToggleExistingTopic = (topic: string) => {
    const exists = topics.some((t) => t.toLowerCase() === topic.toLowerCase());
    if (exists) {
      handleRemoveTopic(topic);
    } else {
      setTopics((prev) => [...prev, topic]);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Enter an RSS or Atom feed URL.');
      return;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      setError('Feed URL must begin with http:// or https://');
      return;
    }
    if (existingUrls.some((u) => u.toLowerCase() === trimmed.toLowerCase())) {
      setError('You are already subscribed to this feed.');
      return;
    }

    const finalTopics = commitTopicInput();

    setSubmitting(true);
    setError(null);
    try {
      await onAdd(trimmed, finalTopics);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add this feed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAdd = async (feed: SuggestedFeed) => {
    const finalTopics = commitTopicInput();
    setSubmitting(true);
    setError(null);
    try {
      await onAdd(feed.url, finalTopics);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to subscribe to this feed.');
    } finally {
      setSubmitting(false);
    }
  };

  const processXmlFile = async (file: File) => {
    const finalTopics = commitTopicInput();
    setUploadingXml(true);
    setSubmitting(true);
    setError(null);
    try {
      await onUploadXml(file, finalTopics);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import this XML file.');
    } finally {
      setUploadingXml(false);
      setSubmitting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void processXmlFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (submitting) return;
    const file = e.dataTransfer.files?.[0];
    if (file) void processXmlFile(file);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-feed-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-950 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50">
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
          <div>
            <h2 id="add-feed-title" className="font-editorial text-2xl font-black tracking-tight">
              Add Publication
            </h2>
            <p className="mt-1 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Subscribe to any RSS or Atom feed and assign your own topics to filter by.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close modal"
            className="p-1 text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          <div>
            <label htmlFor="feed-url" className="block text-xs font-bold text-zinc-800 dark:text-zinc-200">
              Feed URL
            </label>
            <input
              id="feed-url"
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/feed.xml"
              className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-sm font-medium text-zinc-950 caret-zinc-950 placeholder:text-zinc-400 focus:border-red-600 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50 dark:caret-zinc-50 dark:placeholder:text-zinc-400 dark:focus:border-red-500 dark:focus:bg-zinc-950"
            />
          </div>

          <div>
            <label htmlFor="feed-topics" className="block text-xs font-bold text-zinc-800 dark:text-zinc-200">
              Topics to Filter
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="feed-topics"
                type="text"
                value={topicInput}
                onChange={(e) => setTopicInput(e.target.value)}
                onKeyDown={handleTopicKeyDown}
                placeholder="Type a topic (e.g. AI, Climate, Design)"
                className="flex-1 rounded-lg border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-sm font-medium text-zinc-950 caret-zinc-950 placeholder:text-zinc-400 focus:border-red-600 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50 dark:caret-zinc-50 dark:placeholder:text-zinc-400 dark:focus:border-red-500 dark:focus:bg-zinc-950"
              />
              <button
                type="button"
                onClick={() => commitTopicInput()}
                disabled={!topicInput.trim()}
                className="rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-zinc-900 hover:bg-zinc-100 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
              >
                Add Topic
              </button>
            </div>
            <p className="mt-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Press Enter or separate multiple topics with commas.
            </p>

            {topics.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {topics.map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => handleRemoveTopic(topic)}
                    aria-label={`Remove topic ${topic}`}
                    className="inline-flex items-center gap-1 rounded-md bg-zinc-950 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-600 transition-colors cursor-pointer dark:bg-white dark:text-zinc-950 dark:hover:bg-red-500 dark:hover:text-white"
                  >
                    <span>{topic}</span>
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            {existingTopics.length > 0 && (
              <div className="mt-3">
                <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400">
                  Your saved topics
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {existingTopics.map((topic) => {
                    const selected = topics.some((t) => t.toLowerCase() === topic.toLowerCase());
                    return (
                      <button
                        key={topic}
                        type="button"
                        onClick={() => handleToggleExistingTopic(topic)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-bold transition-colors cursor-pointer ${
                          selected
                            ? 'border-red-600 bg-red-600 text-white dark:border-red-500 dark:bg-red-500'
                            : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800'
                        }`}
                      >
                        {topic}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {error && (
            <p className="text-xs font-semibold text-red-600 dark:text-red-400" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg px-4 py-2 text-xs font-bold text-zinc-600 hover:bg-zinc-100 transition-colors cursor-pointer dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-4 py-2.5 text-xs font-bold text-white hover:bg-zinc-800 transition-colors disabled:opacity-60 cursor-pointer dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Fetching Feed…</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Subscribe</span>
                </>
              )}
            </button>
          </div>
        </form>

        <div className="mt-5 border-t border-zinc-200 pt-5 dark:border-zinc-800">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!submitting) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center transition-colors ${
              isDragging
                ? 'border-red-600 bg-red-600/5 dark:border-red-500 dark:bg-red-500/10'
                : 'border-zinc-300 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xml,.rss,.atom,.opml,application/xml,text/xml,text/x-opml"
              onChange={handleFileChange}
              disabled={submitting}
              className="hidden"
              aria-label="Upload XML feed or OPML file"
            />
            <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
              {uploadingXml ? (
                <Loader2 className="h-4 w-4 animate-spin text-red-600 dark:text-red-400" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4 text-red-600 dark:text-red-400" aria-hidden="true" />
              )}
              <span>{uploadingXml ? 'Importing XML…' : 'Upload XML File'}</span>
            </div>
            <p className="mt-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Drop an RSS, Atom, or OPML file here to import locally.
            </p>
            <button
              type="button"
              disabled={submitting}
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 rounded-lg border border-zinc-300 bg-white px-3.5 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-100 disabled:opacity-50 transition-colors cursor-pointer dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              Choose XML File
            </button>
          </div>
        </div>

        <div className="mt-6 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <p className="text-xs font-bold text-zinc-600 dark:text-zinc-400">
            Suggested Publications
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {SUGGESTED_FEEDS.map((feed) => {
              const added = existingUrls.some((u) => u.toLowerCase() === feed.url.toLowerCase());
              return (
                <button
                  key={feed.url}
                  type="button"
                  disabled={added || submitting}
                  onClick={() => void handleQuickAdd(feed)}
                  className="flex items-center justify-between rounded-lg border border-zinc-200 px-3 py-2.5 text-left text-xs transition-colors hover:bg-zinc-100 disabled:opacity-50 disabled:cursor-default cursor-pointer dark:border-zinc-800 dark:hover:bg-zinc-800"
                >
                  <div className="font-bold truncate text-zinc-950 dark:text-zinc-50">
                    {feed.name}
                  </div>
                  <span className="ml-2 shrink-0 font-bold text-red-600 dark:text-red-400">
                    {added ? 'Added' : 'Add'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
