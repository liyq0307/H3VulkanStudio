fn main() {
    // 默认存储骨架只有项目根 models\runtime\outputs 这一份；修改骨架文件时触发重新构建并打入安装包。
    // 注意不能监听整个 runtime\ / outputs\ 目录：下载运行时、生成视频会产生大量文件，导致无谓重建。
    println!("cargo:rerun-if-changed=../models/h3/README.txt");
    println!("cargo:rerun-if-changed=../models/h3/processor/说明.txt");
    println!("cargo:rerun-if-changed=../models/h3/text_encoder/说明.txt");
    println!("cargo:rerun-if-changed=../models/h3/vae/说明.txt");
    println!("cargo:rerun-if-changed=../models/h3/audio_vae/说明.txt");
    println!("cargo:rerun-if-changed=../models/h3/transformer/说明.txt");
    println!("cargo:rerun-if-changed=../runtime/README.txt");
    println!("cargo:rerun-if-changed=../outputs/README.txt");
    println!("cargo:rerun-if-changed=../tmp/README.txt");
    tauri_build::build()
}