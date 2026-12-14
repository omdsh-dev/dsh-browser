using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

internal static class Program
{
    private static int Main()
    {
        var dir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        var nodeExe = File.ReadAllText(Path.Combine(dir, "node-path.txt")).Trim();
        if (!Path.IsPathRooted(nodeExe) || !File.Exists(nodeExe))
            throw new FileNotFoundException("The installed Node executable is unavailable", nodeExe);

        var info = new ProcessStartInfo
        {
            FileName = nodeExe,
            Arguments = "\"" + Path.Combine(dir, "host.mjs") + "\"",
            WorkingDirectory = dir,
            UseShellExecute = false,
            // Node 直接继承浏览器的二进制管道，不通过文本 StreamWriter。
            RedirectStandardInput = false,
            RedirectStandardOutput = false,
            RedirectStandardError = true,
            CreateNoWindow = true,
        };
        using (var child = Process.Start(info))
        {
            var diagnostics = child.StandardError.ReadToEnd();
            child.WaitForExit();
            if (diagnostics.Length > 0)
                File.AppendAllText(Path.Combine(dir, "host.log"), diagnostics);
            return child.ExitCode;
        }
    }
}
