FROM python:3.15-alpine AS builder
WORKDIR /build
COPY build.py release.json ./
COPY public-html/ public-html/
RUN python build.py

FROM httpd:2.4-alpine
LABEL description="OpenBikeSensor Firmware with ESP Web Tools" \
      maintainer="andreas.mandel@gmail.com"
COPY --from=builder /build/site/ /usr/local/apache2/htdocs/
