using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace TextageViewer
{
    /// <summary>アプリから画面に返す応答</summary>
    internal sealed class Reply
    {
        public readonly int Status;
        public readonly string Reason;
        public readonly string ContentType;
        public readonly byte[] Body;

        public Reply(int status, string reason, string contentType, byte[] body)
        {
            Status = status;
            Reason = reason;
            ContentType = contentType;
            Body = body;
        }

        public static Reply Text(int status, string reason, string text)
        {
            return new Reply(status, reason, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes(text));
        }
    }

    /// <summary>
    /// /tx/&lt;path&gt; を https://textage.cc/score/&lt;path&gt; から取得し、Shift_JIS を UTF-8 にして返す。
    /// textage への負荷を抑えるため、取得結果はキャッシュし、取得の間隔を空ける。
    /// </summary>
    internal sealed class TextageProxy
    {
        private const string UpstreamHost = "textage.cc";
        private const string Upstream = "https://" + UpstreamHost + "/score/";
        private const string UserAgent = "Mozilla/5.0 (personal textage viewer)";
        private static readonly TimeSpan TableTtl = TimeSpan.FromDays(1);
        private static readonly TimeSpan ChartTtl = TimeSpan.FromDays(30);
        private static readonly TimeSpan MinInterval = TimeSpan.FromSeconds(1);

        private static readonly HashSet<string> AllowedTables = new HashSet<string>(StringComparer.Ordinal)
        {
            "titletbl.js", "actbl.js", "cstbl.js", "cstbl1.js", "cstbl2.js", "datatbl.js"
        };
        // \d は ASCII 以外の数字にも、$ は末尾の改行の前にも一致するので使わない
        private static readonly Regex ChartPath = new Regex(@"^(?:[0-9]{1,2}|s)/[A-Za-z0-9_]{1,32}\.html\z", RegexOptions.CultureInvariant);
        private static readonly Encoding ShiftJis = Encoding.GetEncoding(932);
        /// <summary>1回の取得で受け取る上限。楽曲表でも数百KBなので十分に大きい</summary>
        private const int MaxResponseBytes = 16 * 1024 * 1024;
        private const int MaxPathLength = 128;

        private readonly string cacheDir;
        private readonly object fetchLock = new object();
        private readonly object cacheLock = new object();
        private DateTime lastFetchUtc = DateTime.MinValue;

        public TextageProxy(string cacheDir)
        {
            this.cacheDir = cacheDir;
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        }

        public static bool IsAllowed(string path)
        {
            if (string.IsNullOrEmpty(path) || path.Length > MaxPathLength || path.IndexOf('\0') >= 0)
            {
                return false;
            }
            return AllowedTables.Contains(path) || ChartPath.IsMatch(path);
        }

        public Reply Get(string path, bool refresh)
        {
            if (!IsAllowed(path))
            {
                return Reply.Text(403, "Forbidden", "許可されていないパスです: " + path);
            }
            string text = refresh ? null : ReadCache(path, false);
            if (text != null)
            {
                return Reply.Text(200, "OK", text);
            }
            try
            {
                return Reply.Text(200, "OK", FetchUpstream(path));
            }
            catch (UpstreamException ex)
            {
                // 再取得を頼まれたとき以外は、期限切れのキャッシュがあればそれを返す
                string stale = refresh ? null : ReadCache(path, true);
                if (stale != null)
                {
                    return Reply.Text(200, "OK", stale);
                }
                return Reply.Text(502, "Bad Gateway", ex.Message);
            }
        }

        private string CacheFile(string path)
        {
            return Path.Combine(cacheDir, path.Replace("/", "__"));
        }

        private string ReadCache(string path, bool allowExpired)
        {
            string file = CacheFile(path);
            // 書きかけのファイルを読まないよう、読み書きは同じロックの中で行う
            lock (cacheLock)
            {
                if (!File.Exists(file))
                {
                    return null;
                }
                TimeSpan ttl = AllowedTables.Contains(path) ? TableTtl : ChartTtl;
                if (!allowExpired && DateTime.UtcNow - File.GetLastWriteTimeUtc(file) > ttl)
                {
                    return null;
                }
                try
                {
                    FileInfo info = new FileInfo(file);
                    if (info.Length > MaxResponseBytes)
                    {
                        return null;
                    }
                    return File.ReadAllText(file, Encoding.UTF8);
                }
                catch (IOException)
                {
                    // 壊れた／同時に削除されたキャッシュは無視して再取得する
                    return null;
                }
            }
        }

        private void WriteCache(string path, string text)
        {
            if (text == null || Encoding.UTF8.GetByteCount(text) > MaxResponseBytes)
            {
                throw new UpstreamException("textage の応答が大きすぎます");
            }
            lock (cacheLock)
            {
                Directory.CreateDirectory(cacheDir);
                string target = CacheFile(path);
                string temporary = target + ".tmp-" + Guid.NewGuid().ToString("N");
                try
                {
                    File.WriteAllText(temporary, text, new UTF8Encoding(false));
                    if (File.Exists(target))
                    {
                        File.Replace(temporary, target, null);
                    }
                    else
                    {
                        File.Move(temporary, target);
                    }
                }
                finally
                {
                    if (File.Exists(temporary)) File.Delete(temporary);
                }
            }
        }

        private string FetchUpstream(string path)
        {
            byte[] raw;
            lock (fetchLock)
            {
                TimeSpan wait = MinInterval - (DateTime.UtcNow - lastFetchUtc);
                if (wait > TimeSpan.Zero)
                {
                    Thread.Sleep(wait);
                }
                try
                {
                    raw = Download(Upstream + path);
                }
                finally
                {
                    lastFetchUtc = DateTime.UtcNow;
                }
            }
            string text = ShiftJis.GetString(raw);
            string head = text.Length > 2000 ? text.Substring(0, 2000) : text;
            if (head.Contains("<title>404"))
            {
                throw new UpstreamException("textage にページがありません: " + path);
            }
            WriteCache(path, text);
            return text;
        }

        private const int MaxRedirects = 3;

        private static byte[] Download(string url)
        {
            Uri current = new Uri(url);
            for (int hop = 0; hop <= MaxRedirects; hop++)
            {
                if (current.Scheme != Uri.UriSchemeHttps || !string.Equals(current.Host, UpstreamHost, StringComparison.OrdinalIgnoreCase))
                {
                    throw new UpstreamException("textage 以外の場所への接続をやめました: " + current);
                }
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(current);
                request.UserAgent = UserAgent;
                request.Timeout = 20000;
                request.ReadWriteTimeout = 20000;
                request.AllowAutoRedirect = false;
                request.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                try
                {
                    using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                    {
                        int code = (int)response.StatusCode;
                        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)
                        {
                            string location = response.Headers["Location"];
                            if (string.IsNullOrEmpty(location))
                            {
                                throw new UpstreamException("textage の転送先が空です: " + current);
                            }
                            Uri next;
                            if (!Uri.TryCreate(current, location, out next))
                            {
                                throw new UpstreamException("textage の転送先が不正です: " + location);
                            }
                            if (next.Scheme != Uri.UriSchemeHttps || !string.Equals(next.Host, UpstreamHost, StringComparison.OrdinalIgnoreCase))
                            {
                                throw new UpstreamException("textage 以外の場所へ転送されたので取得をやめました: " + next);
                            }
                            current = next;
                            continue;
                        }
                        if (response.ContentLength > MaxResponseBytes)
                        {
                            throw new UpstreamException("textage の応答が大きすぎます（" + response.ContentLength + " バイト）: " + current);
                        }
                        using (Stream body = response.GetResponseStream())
                        using (MemoryStream buffer = new MemoryStream())
                        {
                            byte[] chunk = new byte[81920];
                            int read;
                            while ((read = body.Read(chunk, 0, chunk.Length)) > 0)
                            {
                                if (buffer.Length + read > MaxResponseBytes)
                                {
                                    throw new UpstreamException("textage の応答が大きすぎます（上限 " + MaxResponseBytes + " バイト）: " + current);
                                }
                                buffer.Write(chunk, 0, read);
                            }
                            return buffer.ToArray();
                        }
                    }
                }
                catch (WebException ex)
                {
                    HttpWebResponse failed = ex.Response as HttpWebResponse;
                    if (failed != null)
                    {
                        throw new UpstreamException("textage が " + (int)failed.StatusCode + " を返しました: " + current, ex);
                    }
                    throw new UpstreamException("textage に接続できません: " + ex.Message, ex);
                }
            }
            throw new UpstreamException("textage の転送回数が上限を超えました: " + url);
        }
    }

    internal sealed class UpstreamException : Exception
    {
        public UpstreamException(string message) : base(message) { }
        public UpstreamException(string message, Exception inner) : base(message, inner) { }
    }
}
