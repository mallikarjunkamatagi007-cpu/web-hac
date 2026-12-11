const { useState, useEffect } = React;

// 🔴 REPLACE THESE TWO VALUES WITH YOUR SUPABASE PROJECT URL & ANON KEY:
const SUPABASE_URL = "https://hzkscyhgngkfbpanotpi.supabase.co";
    const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh6a3NjeWhnbmdrZmJwYW5vdHBpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4NDc2NjcsImV4cCI6MjExMjQyMzY2N30.hJdQw1NxKX4TmfnGCpzgbpJce86QYt58Zm53ZajREvA";

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

function App() {
  const [posts, setPosts] = useState([]);
  const [content, setContent] = useState("");
  const [username, setUsername] = useState("Team Alpha");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [dbConnected, setDbConnected] = useState(false);
  const [replyOpenId, setReplyOpenId] = useState(null);
  const [replyText, setReplyText] = useState("");

  // Load posts from Supabase on startup + listen for live database inserts
  useEffect(() => {
    fetchPosts();

    const channel = supabaseClient
      .channel("public:posts")
      .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, () => {
        fetchPosts();
      })
      .subscribe();

    return () => {
      supabaseClient.removeChannel(channel);
    };
  }, []);

  async function fetchPosts() {
    const { data, error } = await supabaseClient
      .from("posts")
      .select("*")
      .order("created_at", { ascending: false });

    if (!error && data) {
      setPosts(data);
      setDbConnected(true);
    } else {
      console.error("Supabase Error:", error);
      setDbConnected(false);
    }
    setLoading(false);
  }

  async function handleCreatePost(e) {
    e.preventDefault();
    if (!content.trim() || content.length > 280) return;
    setSubmitting(true);

    const cleanName = username.trim() || "Anonymous";
    const handle = "@" + cleanName.toLowerCase().replace(/[^a-z0-9]/g, "");

    const { error } = await supabaseClient
      .from("posts")
      .insert([{ username: cleanName, handle, content: content.trim(), likes: 0, replies: [] }]);

    if (!error) {
      setContent("");
      fetchPosts();
    } else {
      alert("Database error: Check your Supabase URL and Key in app.js");
    }
    setSubmitting(false);
  }

  async function handleLike(post) {
    const updatedLikes = (post.likes || 0) + 1;
    setPosts(posts.map(p => (p.id === post.id ? { ...p, likes: updatedLikes } : p)));

    await supabaseClient
      .from("posts")
      .update({ likes: updatedLikes })
      .eq("id", post.id);
  }

  async function handleReplySubmit(e, post) {
    e.preventDefault();
    if (!replyText.trim()) return;

    const currentReplies = Array.isArray(post.replies) ? post.replies : [];
    const updatedReplies = [...currentReplies, `${username}: ${replyText.trim()}`];

    setPosts(posts.map(p => (p.id === post.id ? { ...p, replies: updatedReplies } : p)));
    setReplyText("");
    setReplyOpenId(null);

    await supabaseClient
      .from("posts")
      .update({ replies: updatedReplies })
      .eq("id", post.id);
  }

  async function handleDelete(id) {
    setPosts(posts.filter(p => p.id !== id));
    await supabaseClient.from("posts").delete().eq("id", id);
  }

  // Extract top hashtags dynamically
  const getTrendingTags = () => {
    const counts = {};
    posts.forEach(p => {
      const tags = p.content.match(/#[a-zA-Z0-9_]+/g) || [];
      tags.forEach(t => {
        counts[t] = (counts[t] || 0) + 1;
      });
    });
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  };

  // Highlight clickable #hashtags
  const renderFormattedText = (text) => {
    return text.split(" ").map((word, index) => {
      if (word.startsWith("#") && word.length > 1) {
        return (
          <span
            key={index}
            className="hashtag"
            onClick={() => setSearch(word)}
          >
            {word}{" "}
          </span>
        );
      }
      return word + " ";
    });
  };

  const filteredPosts = posts.filter(
    p =>
      p.content.toLowerCase().includes(search.toLowerCase()) ||
      p.username.toLowerCase().includes(search.toLowerCase())
  );

  const trending = getTrendingTags();

  return (
    <div className="app-container">
      {/* Top Navbar */}
      <header className="header">
        <div className="brand">
          <span style={{ color: "#38bdf8", fontSize: "1.4rem" }}>✦</span>
          <h1>Pulse</h1>
          <span className="db-badge">
            {dbConnected ? "● SQL DB Connected" : "○ Check DB Keys"}
          </span>
        </div>
        <div className="user-box">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Your Name"
            title="Edit display name"
          />
        </div>
      </header>

      {/* Search & Trending Hashtags */}
      <div className="toolbar">
        <input
          className="search-input"
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search posts, users, or #hashtags..."
        />
        <div className="trending-row">
          <span>Trending:</span>
          {trending.length > 0 ? (
            trending.map(([tag, count]) => (
              <button
                key={tag}
                className="tag-pill"
                onClick={() => setSearch(search === tag ? "" : tag)}
              >
                {tag} ({count})
              </button>
            ))
          ) : (
            <span>No hashtags yet</span>
          )}
          {search && (
            <button
              className="tag-pill"
              style={{ color: "#f43f5e" }}
              onClick={() => setSearch("")}
            >
              Clear ✕
            </button>
          )}
        </div>
      </div>

      {/* Post Composer */}
      <form className="composer" onSubmit={handleCreatePost}>
        <textarea
          rows="3"
          maxLength="280"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="What's happening? Include #hashtags to trend..."
        />
        <div className="composer-footer">
          <span className={`char-count ${content.length > 250 ? "warn" : ""}`}>
            {280 - content.length} characters left
          </span>
          <button
            className="btn-post"
            type="submit"
            disabled={submitting || !content.trim()}
          >
            {submitting ? "Saving..." : "Post"}
          </button>
        </div>
      </form>

      {/* Timeline Feed */}
      <div>
        {loading ? (
          <p className="status-msg">Fetching posts from Supabase SQL database...</p>
        ) : filteredPosts.length === 0 ? (
          <p className="status-msg">No posts found. Create one above!</p>
        ) : (
          filteredPosts.map((post) => (
            <article key={post.id} className="post-card">
              <div className="post-top">
                <div className="author-info">
                  <div className="avatar">
                    {post.username ? post.username[0].toUpperCase() : "U"}
                  </div>
                  <div>
                    <span className="author-name">{post.username}</span>
                    <span className="author-handle">
                      {post.handle} · {new Date(post.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                </div>
                <button
                  className="delete-btn"
                  onClick={() => handleDelete(post.id)}
                  title="Delete from DB"
                >
                  ✕
                </button>
              </div>

              <div className="post-body">{renderFormattedText(post.content)}</div>

              {/* Nested Replies */}
              {Array.isArray(post.replies) && post.replies.length > 0 && (
                <div className="replies-box">
                  {post.replies.map((r, i) => (
                    <div key={i} className="reply-item">↳ {r}</div>
                  ))}
                </div>
              )}

              {/* Actions Bar */}
              <div className="post-actions">
                <button className="action-btn" onClick={() => handleLike(post)}>
                  ♥ Like ({post.likes || 0})
                </button>
                <button
                  className="action-btn"
                  onClick={() => setReplyOpenId(replyOpenId === post.id ? null : post.id)}
                >
                  💬 Reply ({Array.isArray(post.replies) ? post.replies.length : 0})
                </button>
              </div>

              {/* Reply Input Box */}
              {replyOpenId === post.id && (
                <form className="reply-form" onSubmit={(e) => handleReplySubmit(e, post)}>
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a reply..."
                    autoFocus
                  />
                  <button type="submit">Send</button>
                </form>
              )}
            </article>
          ))
        )}
      </div>
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(<App />);