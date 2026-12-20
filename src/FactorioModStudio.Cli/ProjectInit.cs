using FactorioModStudio.Core;

namespace FactorioModStudio.Cli;

internal static class ProjectInit
{
    // Match the release introducing smoke --pack. Older CLIs may silently ignore an unknown flag.
    private const string Workflow = """
        name: Test Factorio mod
        on:
          push:
          workflow_dispatch:

        permissions:
          contents: read

        jobs:
          test:
            runs-on: ubuntu-latest
            timeout-minutes: 30
            steps:
              - uses: actions/checkout@v4
                with:
                  persist-credentials: false
              - uses: actions/setup-dotnet@v4
                with:
                  dotnet-version: '10.0.x'
              - name: Install Factorio Mod Studio
                run: dotnet tool install --tool-path "$RUNNER_TEMP/tools" FactorioModStudio.Cli --version 0.5.0
              - name: Validate
                run: '"$RUNNER_TEMP/tools/fmstudio" validate'
              - name: Pack and smoke-test the ZIP
                id: test
                shell: python
                run: |
                  import hashlib, json, os, pathlib, subprocess

                  tool = pathlib.Path(os.environ["RUNNER_TEMP"]) / "tools" / "fmstudio"
                  test = subprocess.run([tool, "smoke", "--pack", "--install", "--json"], stdout=subprocess.PIPE)
                  print(test.stdout.decode("utf-8"))
                  test.check_returncode()
                  report = json.loads(test.stdout)
                  path = pathlib.Path("dist") / report["archive"]
                  with path.open("rb") as archive:
                      digest = hashlib.file_digest(archive, "sha256").hexdigest().upper()
                  if not report["passed"] or digest != report["sha256"]:
                      raise SystemExit("The ZIP does not match the successful smoke test.")
                  with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                      print(f"zip={path.as_posix()}", file=output)
              - name: Save tested ZIP
                uses: actions/upload-artifact@v4
                with:
                  name: tested-mod
                  path: ${{ steps.test.outputs.zip }}
                  if-no-files-found: error
        """;

    public static void Create(string root, bool ci, TextWriter output)
    {
        var config = Path.Combine(root, ProjectConfig.FileName);
        var workflow = Path.Combine(root, ".github", "workflows", "fmstudio.yml");
        var template = Workflow.ReplaceLineEndings("\n") + "\n";
        var existingWorkflow = false;
        if (ci)
        {
            foreach (var path in new[] { root, Path.Combine(root, ".github"), Path.GetDirectoryName(workflow)!, workflow })
            {
                if (new FileInfo(path).LinkTarget != null ||
                    (Directory.Exists(path) || File.Exists(path)) && File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint))
                    throw new FmsException($"Cannot initialize CI through a link: {path}");
                if (path != workflow && File.Exists(path))
                    throw new FmsException($"CI requires a directory at {path}. No files were changed.");
            }
            existingWorkflow = File.Exists(workflow);
            if (Directory.Exists(workflow) || existingWorkflow &&
                (new FileInfo(workflow).Length > 16384 || File.ReadAllText(workflow).ReplaceLineEndings("\n") != template))
                throw new FmsException($"A different workflow already exists at {workflow}. No files were changed.");
        }

        if (File.Exists(config)) output.WriteLine($"{ProjectConfig.FileName} already exists; leaving it unchanged.");
        else
        {
            CreateFile(config, ProjectConfig.Template + Environment.NewLine);
            output.WriteLine($"Created {config}");
            output.WriteLine("Add `.fmstudio/` and `dist/` to your .gitignore.");
        }

        if (!ci) return;
        if (existingWorkflow) output.WriteLine($"Workflow already exists: {workflow}");
        else
        {
            CreateFile(workflow, template);
            output.WriteLine($"Created {workflow}");
        }
    }

    private static void CreateFile(string path, string content)
    {
        var directory = Path.GetDirectoryName(path)!;
        Directory.CreateDirectory(directory);
        var temp = Path.Combine(directory, $".init-{Guid.NewGuid():N}.tmp");
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write))
            using (var writer = new StreamWriter(stream)) writer.Write(content);
            File.Move(temp, path);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
}
