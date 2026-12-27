# The Linux that VRX is built on for other people. VRX needs a C library (glibc) of at least the
# version it met here, so this is an old one on purpose, and a newer one shuts people out. Its
# own support has ended: it is only used for building, and nothing of it gets into VRX.
FROM ubuntu:20.04@sha256:8feb4d8ca5354def3d8fce243717141ce31e2c428701f6682bd2fafe15388214

# Nobody is there to say in which time zone it is.
ENV DEBIAN_FRONTEND=noninteractive
COPY linux-packages.sh /
RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates curl \
  && /linux-packages.sh && rm -rf /var/lib/apt/lists/*

# rustup fetches the Rust that rust-toolchain.toml names, once it is asked to build.
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH
RUN curl -fsSL -o /rustup-init \
    https://static.rust-lang.org/rustup/archive/1.29.4/x86_64-unknown-linux-gnu/rustup-init \
  && echo "dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13  /rustup-init" \
    | sha256sum --check \
  && chmod 755 /rustup-init \
  && /rustup-init -y --no-modify-path --profile minimal --default-toolchain none \
  && rm /rustup-init && chmod -R a+rwX /opt
