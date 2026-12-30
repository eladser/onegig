# Blood 0.0.26 plus the Clang and wasm-ld it needs to link WebAssembly.
FROM debian:13-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends clang lld curl ca-certificates && rm -rf /var/lib/apt/lists/*
ADD https://github.com/anomalyco/blood/releases/download/v0.0.26/blood-0.0.26-linux-x86_64.tar.gz /tmp/blood.tar.gz
RUN echo "48d8559540831112ae35d5699db990eec5176566eee8e3ac29505fd34e62c1e6  /tmp/blood.tar.gz" | sha256sum -c - && mkdir /blood && tar xzf /tmp/blood.tar.gz -C /blood && rm /tmp/blood.tar.gz
WORKDIR /k
CMD cp -r /src/. /k/ && /blood/blood check . && /blood/blood test . && /blood/blood build onegig.root -o /out/onegig.wasm --cdylib --target wasm32-unknown-unknown
