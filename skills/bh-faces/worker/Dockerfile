FROM python:3.12-slim
# ffmpeg cuts the clips of the memory films (zscale/tonemap for iPhone HDR, libx264).
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
# Freed pictures go back to the system at once. Without this the server process grew with every request (threads,
# large buffers) until models and ffmpeg no longer fitted into the container.
ENV MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=131072 MALLOC_TRIM_THRESHOLD_=131072
# pillow-heif reads HEIC/HEIF (bundled libheif + libde265, LGPL); only used for decoding, the image is never handed out.
RUN pip install --no-cache-dir "opencv-python-headless==4.10.0.84" "numpy<2" "pillow==11.3.0" "pillow-heif==1.1.1"
# What a picture shows (work, paperwork, private): CLIP ViT-B/32 image half, 8-bit ONNX. License MIT (openai/CLIP),
# export Xenova/clip-vit-base-patch32 at a fixed revision. Only loaded here, the container has no network at run time.
RUN pip install --no-cache-dir "onnxruntime==1.20.1"
ADD --checksum=sha256:b95448754a6ae56964ec80c570c80bb9863787ee85f51b664abed8c0e5f22a7a https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/vision_model_uint8.onnx /models/clip-vision.onnx
COPY topic.py /app/
ADD --checksum=sha256:8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4 https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx /models/yunet.onnx
ADD https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx /models/sface.onnx
RUN chmod 644 /models/*.onnx
COPY analyze.py engine.py models.py pictures.py clip.py clip_http.py look.py torso.py selftest.py /app/
# Videos are worked on here (a volume, the root stays read-only).
RUN install -d -o 1000 -g 1000 /work
# The build fails if JPEG, PNG or HEIC can no longer be read, or a video can no longer be cut.
RUN cd /app && python selftest.py
# The build fails if the picture model no longer loads or answers.
COPY selftest_topic.py /app/
RUN cd /app && python selftest_topic.py
USER 1000
CMD ["python", "-u", "/app/analyze.py"]
