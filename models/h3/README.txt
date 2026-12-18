本目录是 H3 Studio 的默认模型目录。

模型应放在 h3\ 下的五个子目录中：
  processor\      提示词预处理（分词器与词表）
  text_encoder\   Qwen3-VL 文本编码器
  vae\            视频 VAE
  audio_vae\      音频 VAE
  transformer\    DiT 扩散主干（核心权重）

推荐方式：在 H3 Studio「模型库」页点击「直接下载」，权重会自动下载并解压到本目录对应子目录。
手动方式：从 https://huggingface.co/nihui-szyl/h3-ncnn 或 https://www.modelscope.cn/models/nihuisyzl/h3-ncnn
下载对应子目录内容，按目录名放入即可。也可在「设置」页修改模型目录指向任意位置。
