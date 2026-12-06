FROM python:3.12-slim
# pillow-heif reads HEIC/HEIF (bundled libheif + libde265, LGPL); only used for decoding, the image is never handed out.
RUN pip install --no-cache-dir "opencv-python-headless==4.10.0.84" "numpy<2" "pillow==11.3.0" "pillow-heif==1.1.1"
ADD --checksum=sha256:8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4 https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx /models/yunet.onnx
ADD https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx /models/sface.onnx
RUN chmod 644 /models/*.onnx
COPY analyze.py selftest.py /app/
# The build fails if JPEG, PNG or HEIC can no longer be read.
RUN cd /app && python selftest.py
USER 1000
CMD ["python", "-u", "/app/analyze.py"]
