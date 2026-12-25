PYTHON ?= python3
SH     ?= sh

.PHONY: all clean check deploy ci-deploy

all:
	PYTHON="$(PYTHON)" $(SH) scripts/build.sh

clean:
	rm -rf dist

check: all
	$(SH) scripts/check.sh

deploy: check
	$(SH) scripts/deploy.sh

ci-deploy: check
	$(SH) scripts/ci-deploy.sh
