fn main() {
    // The static speech bridge uses Swift's system concurrency runtime.
    // Cargo link arguments must be set on the final executable or test.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
}
