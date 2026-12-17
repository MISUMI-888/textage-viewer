using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Windows.Forms;

namespace TextageViewer
{
    internal static class Program
    {
        /// <summary>exe と同じフォルダにある app\。DLL と画面のファイルを置く</summary>
        public static readonly string AppDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");

        [STAThread]
        private static void Main()
        {
            // WebView2 の DLL は exe の隣ではなく app\ にあるので、読み込み先を教える
            AppDomain.CurrentDomain.AssemblyResolve += ResolveFromAppDir;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Run();
        }

        // MainForm の型（WebView2 を参照する）は、AssemblyResolve を登録したあとで読み込ませる
        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void Run()
        {
            Application.Run(new MainForm());
        }

        private static readonly System.Collections.Generic.HashSet<string> AllowedAssemblies =
            new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "Microsoft.Web.WebView2.Core",
                "Microsoft.Web.WebView2.WinForms",
            };

        private static Assembly ResolveFromAppDir(object sender, ResolveEventArgs args)
        {
            string name = new AssemblyName(args.Name).Name;
            if (string.IsNullOrEmpty(name) || !AllowedAssemblies.Contains(name))
            {
                return null;
            }
            string file = Path.Combine(AppDir, name + ".dll");
            return File.Exists(file) ? Assembly.LoadFrom(file) : null;
        }
    }
}
