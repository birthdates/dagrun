.PHONY: all clean test package

CC = gcc
CFLAGS = -O2 -Wall

# @duration: 12
codegen:
	@echo "Generating protobuf bindings"

# @duration: 26
libcore: codegen
	$(CC) $(CFLAGS) -c core.c

# @duration: 22
libnet: codegen
	$(CC) $(CFLAGS) -c net.c

# @duration: 18
app: libcore libnet
	$(CC) $(CFLAGS) -o app main.c

# @duration: 34
test: app
	./app --test

# @duration: 14
package: app test
	tar -czf release.tar.gz app

all: package
