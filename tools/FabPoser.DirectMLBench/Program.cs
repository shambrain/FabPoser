using System.Diagnostics;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;

// Native ONNX Runtime DirectML preflight/benchmark on the local AMD GPU.
// Usage: FabPoser.DirectMLBench <model.onnx> [inputSize]
var modelPath = args.Length > 0 ? args[0] : "public/models/depthanythingv2_model_fp16.onnx";
var size = args.Length > 1 ? int.Parse(args[1]) : 512;
Console.WriteLine($"providers=[{string.Join(",", OrtEnv.Instance().GetAvailableProviders())}]");
Console.WriteLine($"os={Environment.OSVersion.VersionString} model={Path.GetFileName(modelPath)} inputSize={size}");
try
{
    using var opts = new SessionOptions();
    opts.AppendExecutionProvider_DML(0);
    opts.GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL;
    var sw = Stopwatch.StartNew();
    using var session = new InferenceSession(modelPath, opts);
    var sessionMs = sw.ElapsedMilliseconds;
    var inputName = session.InputMetadata.Keys.First();
    var outputName = session.OutputMetadata.Keys.First();
    var shape = inputName == "pixel_values" && modelPath.Contains("fp16") ? new[] { 1, 3, size, size } : new[] { 1, 3, size, size };
    var data = new float[3 * size * size];
    for (var i = 0; i < data.Length; i++) data[i] = (i % 255) / 255f;
    var tensor = new DenseTensor<float>(data, shape);
    for (var run = 0; run < 2; run++)
    {
        sw.Restart();
        using var results = session.Run(new[] { NamedOnnxValue.CreateFromTensor(inputName, tensor) });
        var outVal = results.First();
        var dims = string.Join("x", outVal.AsTensor<float>().Dimensions.ToArray());
        Console.WriteLine($"run={run} sessionMs={sessionMs} runMs={sw.ElapsedMilliseconds} input={inputName}[{string.Join("x", shape)}] output={outputName}[{dims}]");
    }
}
catch (Exception ex)
{
    Console.WriteLine($"directml-failed: {ex.GetType().Name}: {ex.Message.Split('\n')[0]}");
}
