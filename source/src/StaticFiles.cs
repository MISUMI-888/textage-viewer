using System;
using System.Collections.Generic;
using System.IO;

namespace TextageViewer
{
    /// <summary>exe と同じフォルダの static\ にある画面のファイルを返す</summary>
    internal sealed class StaticFiles
    {
        private static readonly Dictionary<string, string> ContentTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".js", "text/javascript; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" },
            { ".json", "application/json; charset=utf-8" },
            { ".png", "image/png" },
            { ".svg", "image/svg+xml" },
            { ".ico", "image/x-icon" },
            { ".ttf", "font/ttf" },
            { ".woff2", "font/woff2" },
            { ".wav", "audio/wav" },
        };

        private readonly string root;

        public StaticFiles(string root)
        {
            this.root = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        }

        internal static bool TryNormalizePath(string urlPath, out string normalized)
        {
            normalized = null;
            if (urlPath == null)
            {
                return false;
            }
            string decoded;
            try
            {
                decoded = Uri.UnescapeDataString(urlPath);
            }
            catch (UriFormatException)
            {
                return false;
            }
            if (decoded.IndexOf('\0') >= 0 || decoded.IndexOf('\\') >= 0)
            {
                return false;
            }
            string trimmed = decoded.TrimStart('/');
            if (trimmed.Length == 0)
            {
                normalized = "/index.html";
                return true;
            }
            string[] segments = trimmed.Split('/');
            for (int i = 0; i < segments.Length; i++)
            {
                if (segments[i].Length == 0 || segments[i] == "." || segments[i] == "..")
                {
                    return false;
                }
            }
            normalized = "/" + trimmed;
            return true;
        }

        public Reply Get(string urlPath)
        {
            string normalized;
            if (!TryNormalizePath(urlPath, out normalized))
            {
                return Reply.Text(400, "Bad Request", "パスが正しくありません: " + urlPath);
            }
            string relative = normalized.TrimStart('/');
            string full;
            try
            {
                full = Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
            }
            catch (ArgumentException)
            {
                return Reply.Text(400, "Bad Request", "パスが正しくありません: " + urlPath);
            }
            // static\ の外は返さない（シンボリックリンク・ジャンクションも拒否する）
            if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(full) || HasReparsePoint(full))
            {
                return Reply.Text(404, "Not Found", "ファイルがありません: " + urlPath);
            }
            string type;
            if (!ContentTypes.TryGetValue(Path.GetExtension(full), out type))
            {
                type = "application/octet-stream";
            }
            return new Reply(200, "OK", type, File.ReadAllBytes(full));
        }

        private bool HasReparsePoint(string fullPath)
        {
            string current = fullPath;
            string rootTrimmed = root.TrimEnd(Path.DirectorySeparatorChar);
            while (!string.IsNullOrEmpty(current) && current.Length >= rootTrimmed.Length)
            {
                FileAttributes attr = File.GetAttributes(current);
                if ((attr & FileAttributes.ReparsePoint) != 0)
                {
                    return true;
                }
                if (string.Equals(current, rootTrimmed, StringComparison.OrdinalIgnoreCase))
                {
                    break;
                }
                current = Path.GetDirectoryName(current);
            }
            return false;
        }
    }
}
